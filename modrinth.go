package main

// Клиент Modrinth: выбор адреса по «здоровью», подстраховочный запрос, кэш в памяти и на диске.
//
//  • Адреса: официальный API, зеркало из настроек, MCIM. Тестовых серверов здесь нет.
//  • Сначала идёт один запрос на лучший адрес; если тот молчит hedgeDelay или вернул ошибку,
//    запускается следующий. Берётся первый ответ правильной формы.
//  • Свежий кэш отдаётся сразу; устаревший — сразу с обновлением в фоне (или только при сбое сети).
//  • Одинаковые одновременные запросы объединяются.

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var (
	modrinthOfficial = "https://api.modrinth.com/v2"
	mcimModrinth     = "https://mod.mcimirror.top/modrinth/v2"
	hedgeDelay       = 700 * time.Millisecond
)

const (
	mrAttemptTimeout = 12 * time.Second
	mrMaxBody        = 16 << 20
	mrMemLimit       = 300
)

// modrinthBases — адреса API в порядке по умолчанию (дальше порядок меняется по результатам запросов).
func modrinthBases(s Settings) []string {
	var out []string
	seen := map[string]bool{}
	for _, u := range []string{modrinthOfficial, s.MirrorAPI, defaultMirrorAPI, mcimModrinth} {
		u = strings.TrimRight(strings.TrimSpace(u), "/")
		if u == "" || seen[u] || strings.Contains(u, "staging-api.") {
			continue
		}
		seen[u] = true
		out = append(out, u)
	}
	return out
}

// ---------- здоровье адресов ----------

type mrHealth struct {
	lat   time.Duration // сглаженное время ответа, 0 — ещё не измеряли
	fails int
	until time.Time // до этого времени адрес пробуется последним
}

type mrEntry struct {
	at time.Time
	b  []byte
}

type mrFlight struct {
	done chan struct{}
	b    []byte
	err  error
}

type mrClient struct {
	mu     sync.Mutex
	health map[string]*mrHealth
	mem    map[string]mrEntry
	flight map[string]*mrFlight
	dir    string // дисковый кэш; пусто — только память
}

var mr = newMrClient()

func newMrClient() *mrClient {
	return &mrClient{health: map[string]*mrHealth{}, mem: map[string]mrEntry{}, flight: map[string]*mrFlight{}}
}

func (c *mrClient) h(base string) *mrHealth {
	x := c.health[base]
	if x == nil {
		x = &mrHealth{}
		c.health[base] = x
	}
	return x
}

func (c *mrClient) order(bases []string) []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	score := map[string]time.Duration{}
	for i, b := range bases {
		x := c.h(b)
		v := x.lat
		if v == 0 {
			v = hedgeDelay/2 + time.Duration(i)*time.Millisecond*50
		}
		if x.until.After(now) {
			v += time.Hour
		}
		score[b] = v
	}
	out := append([]string(nil), bases...)
	sort.SliceStable(out, func(i, j int) bool { return score[out[i]] < score[out[j]] })
	return out
}

func (c *mrClient) ok(base string, d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	x := c.h(base)
	if x.lat == 0 {
		x.lat = d
	} else {
		x.lat = (x.lat*2 + d) / 3
	}
	x.fails, x.until = 0, time.Time{}
}

// slow — адрес не успел ответить раньше другого: считаем, что он не быстрее d.
func (c *mrClient) slow(base string, d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if x := c.h(base); x.lat < d {
		x.lat = d
	}
}

func (c *mrClient) fail(base string, wait time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	x := c.h(base)
	x.fails++
	if wait == 0 {
		wait = time.Duration(min(x.fails, 10)) * 20 * time.Second
	}
	x.until = time.Now().Add(wait)
}

type mrStatus struct {
	code  int
	retry time.Duration
}

func (e *mrStatus) Error() string { return "HTTP " + strconv.Itoa(e.code) }

// ---------- запрос ----------

// validShape отсекает зеркала, отвечающие 200 с чужим JSON (страница ошибки, заглушка).
func validShape(path string, b []byte) bool {
	switch {
	case strings.HasPrefix(path, "/search?"):
		var x struct {
			Hits  *[]json.RawMessage `json:"hits"`
			Total *int               `json:"total_hits"`
		}
		return json.Unmarshal(b, &x) == nil && x.Hits != nil && x.Total != nil
	case strings.HasPrefix(path, "/project/") && strings.Contains(path, "/version"):
		var x []json.RawMessage
		return json.Unmarshal(b, &x) == nil && x != nil
	case strings.HasPrefix(path, "/version/"):
		var x struct {
			ID    string            `json:"id"`
			Files []json.RawMessage `json:"files"`
		}
		return json.Unmarshal(b, &x) == nil && x.ID != "" && x.Files != nil
	}
	return json.Valid(b)
}

func mrFetchOne(ctx context.Context, base, path string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, mrAttemptTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", base+path, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mobilix-PC/"+appVersion+" (github.com/Kumolix/Mobilix-Launcher-PC)")
	resp, err := httpc.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		e := &mrStatus{code: resp.StatusCode}
		if n, err := strconv.Atoi(resp.Header.Get("Retry-After")); err == nil && n > 0 {
			e.retry = time.Duration(min(n, 300)) * time.Second
		}
		return nil, e
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, mrMaxBody))
	if err == nil && !validShape(path, b) {
		err = errors.New("неверный ответ")
	}
	return b, err
}

// race — подстраховочный опрос адресов.
func (c *mrClient) race(ctx context.Context, bases []string, path string) ([]byte, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	bases = c.order(bases)
	type res struct {
		i   int
		b   []byte
		err error
	}
	ch := make(chan res, len(bases))
	started := make([]time.Time, len(bases))
	finished := make([]bool, len(bases))
	next, pending := 0, 0
	timer := time.NewTimer(hedgeDelay)
	defer timer.Stop()
	launch := func() {
		if next >= len(bases) {
			return
		}
		i := next
		next++
		pending++
		started[i] = time.Now()
		go func() {
			b, err := mrFetchOne(ctx, bases[i], path)
			ch <- res{i, b, err}
		}()
		timer.Reset(hedgeDelay)
	}
	launch()
	var errs []string
	for pending > 0 {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-timer.C:
			launch()
		case r := <-ch:
			pending--
			finished[r.i] = true
			base := bases[r.i]
			if r.err == nil {
				c.ok(base, time.Since(started[r.i]))
				for j := 0; j < r.i; j++ {
					if !finished[j] {
						c.slow(bases[j], time.Since(started[j]))
					}
				}
				return r.b, nil
			}
			var st *mrStatus
			switch {
			case errors.As(r.err, &st) && st.code == 404: // у зеркала может не быть проекта: не штрафуем
			case errors.As(r.err, &st) && st.code == 429:
				c.fail(base, max(st.retry, 30*time.Second))
			default:
				if ctx.Err() == nil {
					c.fail(base, 0)
				}
			}
			host := base
			if u, err := url.Parse(base); err == nil {
				host = u.Host
			}
			errs = append(errs, host+": "+shortErr(r.err))
			launch()
		}
	}
	if len(errs) == 0 {
		return nil, errors.New("нет адресов Modrinth")
	}
	return nil, errors.New(strings.Join(errs, "; "))
}

// ---------- кэш ----------

// mrTTL: сколько ответ считается свежим и можно ли показать устаревший сразу.
func mrTTL(path string) (fresh time.Duration, staleNow bool) {
	switch {
	case strings.HasPrefix(path, "/search?"):
		return 5 * time.Minute, true
	case strings.HasPrefix(path, "/version/"):
		return 24 * time.Hour, true
	}
	return 2 * time.Minute, false // список версий проекта: новые выпуски должны появляться
}

func (c *mrClient) file(path string) string {
	sum := sha1.Sum([]byte(path))
	return filepath.Join(c.dir, hex.EncodeToString(sum[:])+".json")
}

func (c *mrClient) cached(path string) (mrEntry, bool) {
	c.mu.Lock()
	e, ok := c.mem[path]
	dir := c.dir
	c.mu.Unlock()
	if ok || dir == "" {
		return e, ok
	}
	st, err := os.Stat(c.file(path))
	if err != nil || time.Since(st.ModTime()) > 7*24*time.Hour {
		return e, false
	}
	b, err := os.ReadFile(c.file(path))
	if err != nil || !validShape(path, b) {
		return e, false
	}
	return mrEntry{st.ModTime(), b}, true
}

func (c *mrClient) store(path string, b []byte) {
	c.mu.Lock()
	if len(c.mem) >= mrMemLimit {
		oldest, at := "", time.Now()
		for k, v := range c.mem {
			if v.at.Before(at) {
				oldest, at = k, v.at
			}
		}
		delete(c.mem, oldest)
	}
	c.mem[path] = mrEntry{time.Now(), b}
	dir := c.dir
	c.mu.Unlock()
	if dir != "" {
		_ = writeFileAtomic(c.file(path), b, 0o644)
	}
}

// load выполняет один сетевой запрос на путь, сколько бы вызывающих его ни ждало.
// Запрос не отменяется вместе с первым вызывающим: результат пригодится остальным и кэшу.
func (c *mrClient) load(ctx context.Context, bases []string, path string) ([]byte, error) {
	c.mu.Lock()
	f := c.flight[path]
	if f == nil {
		f = &mrFlight{done: make(chan struct{})}
		c.flight[path] = f
		go func() {
			nctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			f.b, f.err = c.race(nctx, bases, path)
			if f.err == nil {
				c.store(path, f.b)
			}
			c.mu.Lock()
			delete(c.flight, path)
			c.mu.Unlock()
			close(f.done)
		}()
	}
	c.mu.Unlock()
	select {
	case <-f.done:
		return f.b, f.err
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (c *mrClient) get(ctx context.Context, s Settings, path string, v any) error {
	bases := modrinthBases(s)
	fresh, staleNow := mrTTL(path)
	e, have := c.cached(path)
	if have && time.Since(e.at) < fresh {
		return json.Unmarshal(e.b, v)
	}
	if have && staleNow {
		go func() { _, _ = c.load(context.Background(), bases, path) }()
		return json.Unmarshal(e.b, v)
	}
	b, err := c.load(ctx, bases, path)
	if err != nil {
		if have && ctx.Err() == nil {
			return json.Unmarshal(e.b, v)
		}
		return err
	}
	return json.Unmarshal(b, v)
}

// ---------- API ----------

type mrHit struct {
	ProjectID   string   `json:"project_id"`
	Title       string   `json:"title"`
	Description string   `json:"description"`
	IconURL     string   `json:"icon_url"`
	Author      string   `json:"author"`
	Downloads   int      `json:"downloads"`
	Categories  []string `json:"categories"`
}

type mrPage struct {
	Hits  []mrHit `json:"hits"`
	Total int     `json:"total_hits"`
}

func mrSearch(ctx context.Context, s Settings, query string, facets [][]string, offset, limit int) (mrPage, error) {
	fb, _ := json.Marshal(facets)
	v := url.Values{}
	v.Set("query", query)
	v.Set("facets", string(fb))
	v.Set("limit", strconv.Itoa(limit))
	v.Set("offset", strconv.Itoa(offset))
	if query == "" {
		v.Set("index", "downloads")
	} else {
		v.Set("index", "relevance")
	}
	var p mrPage
	err := mr.get(ctx, s, "/search?"+v.Encode(), &p)
	return p, err
}

// mrFacets строит фильтры поиска. mc/loader пустые — без фильтра совместимости.
func mrFacets(typ, mc, loader string, cats []string) [][]string {
	var f [][]string
	if typ == "datapack" { // в API v2 датапаки — это категория, а не тип проекта
		f = append(f, []string{"categories:datapack"})
	} else {
		f = append(f, []string{"project_type:" + typ})
	}
	if mc != "" {
		f = append(f, []string{"versions:" + mc})
		if typ == "mod" {
			var or []string
			for _, l := range mrLoaders(loader) {
				or = append(or, "categories:"+l)
			}
			if len(or) > 0 {
				f = append(f, or)
			}
		}
	}
	var or []string
	for _, c := range cats {
		if c = strings.TrimSpace(c); c != "" && !strings.ContainsAny(c, "\":[]") {
			or = append(or, "categories:"+c)
		}
	}
	if len(or) > 0 {
		f = append(f, or)
	}
	return f
}

type mrFile struct {
	URL      string `json:"url"`
	Filename string `json:"filename"`
	Primary  bool   `json:"primary"`
	Hashes   struct {
		SHA1 string `json:"sha1"`
	} `json:"hashes"`
}

type mrDep struct {
	ProjectID string `json:"project_id"`
	VersionID string `json:"version_id"`
	Type      string `json:"dependency_type"`
}

type mrVersion struct {
	ID           string   `json:"id"`
	ProjectID    string   `json:"project_id"`
	Name         string   `json:"name"`
	VersionNum   string   `json:"version_number"`
	Kind         string   `json:"version_type"` // release | beta | alpha
	Published    string   `json:"date_published"`
	GameVersions []string `json:"game_versions"`
	Loaders      []string `json:"loaders"`
	Files        []mrFile `json:"files"`
	Dependencies []mrDep  `json:"dependencies"`
}

func (v mrVersion) file() (mrFile, bool) {
	for _, f := range v.Files {
		if f.Primary {
			return f, true
		}
	}
	if len(v.Files) > 0 {
		return v.Files[0], true
	}
	return mrFile{}, false
}

// mrVersionLoaders — под какие «загрузчики» искать файл этого типа.
func mrVersionLoaders(typ, loader string) []string {
	switch typ {
	case "mod":
		return mrLoaders(loader)
	case "datapack": // иначе у проекта «мод + датапак» мог скачаться jar мода
		return []string{"datapack"}
	}
	return nil
}

// mrVersions — версии проекта, новые первыми. mc пустая — без фильтра по версии игры.
func mrVersions(ctx context.Context, s Settings, id, mc string, loaders []string) ([]mrVersion, error) {
	q := url.Values{}
	if mc != "" {
		b, _ := json.Marshal([]string{mc})
		q.Set("game_versions", string(b))
	}
	if len(loaders) > 0 {
		b, _ := json.Marshal(loaders)
		q.Set("loaders", string(b))
	}
	p := "/project/" + url.PathEscape(id) + "/version"
	if len(q) > 0 {
		p += "?" + q.Encode()
	}
	var out []mrVersion
	if err := mr.get(ctx, s, p, &out); err != nil {
		return nil, err
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Published > out[j].Published })
	return out, nil
}

// mrBest выбирает версию: сначала предпочтительный загрузчик, затем release → beta → alpha, затем новизна.
// vers уже отсортированы по дате.
func mrBest(vers []mrVersion, loaders []string) (mrVersion, bool) {
	rank := func(v mrVersion) int {
		l := len(loaders)
		for i, want := range loaders {
			for _, have := range v.Loaders {
				if have == want && i < l {
					l = i
				}
			}
		}
		k := 0
		switch v.Kind {
		case "beta":
			k = 1
		case "alpha":
			k = 2
		}
		return l*10 + k
	}
	best, found := mrVersion{}, false
	for _, v := range vers {
		if len(v.Files) > 0 && (!found || rank(v) < rank(best)) {
			best, found = v, true
		}
	}
	return best, found
}

// ---------- картинки ----------

const imgMax = 8 << 20

var (
	imgSlots = make(chan struct{}, 12)
	imgBadMu sync.Mutex
	imgBad   = map[string]time.Time{}
)

// imageType — тип картинки по содержимому; пусто, если это не картинка.
func imageType(b []byte) string {
	if len(b) < 12 {
		return ""
	}
	head := strings.ToLower(string(b[:min(len(b), 512)]))
	if strings.Contains(head, "<svg") && !strings.Contains(head, "<html") {
		return "image/svg+xml"
	}
	if ct := http.DetectContentType(b); strings.HasPrefix(ct, "image/") {
		return ct
	}
	return ""
}

func fetchImage(ctx context.Context, u string) ([]byte, error) {
	urls := urlsWithMirrors(u)
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	ch := make(chan []byte, len(urls))
	get := func(x string) {
		var b []byte
		if resp, err := httpGet(ctx, x); err == nil {
			b, err = io.ReadAll(io.LimitReader(resp.Body, imgMax+1))
			resp.Body.Close()
			if err != nil || len(b) > imgMax || imageType(b) == "" { // обрезанное и не-картинки не кэшируем
				b = nil
			}
		}
		ch <- b
	}
	go get(urls[0])
	next, pending := 1, 1
	t := time.NewTimer(hedgeDelay)
	defer t.Stop()
	for pending > 0 {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-t.C:
			if next < len(urls) {
				go get(urls[next])
				next++
				pending++
			}
		case b := <-ch:
			pending--
			if b != nil {
				return b, nil
			}
			if next < len(urls) {
				go get(urls[next])
				next++
				pending++
			}
		}
	}
	return nil, fmt.Errorf("нет картинки: %s", u)
}

// hImg отдаёт иконки Modrinth через лаунчер с кэшем на диске.
func (a *App) hImg(w http.ResponseWriter, r *http.Request) {
	u := r.URL.Query().Get("u")
	if !strings.HasPrefix(u, "https://cdn.modrinth.com/") {
		jerr(w, 400, "bad url")
		return
	}
	sum := sha1.Sum([]byte(u))
	f := a.path("cache", "img", hex.EncodeToString(sum[:])+".bin")
	b, err := os.ReadFile(f)
	if err != nil || imageType(b) == "" {
		imgBadMu.Lock()
		bad := time.Since(imgBad[u]) < time.Minute
		imgBadMu.Unlock()
		if bad {
			jerr(w, 502, "no image")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		select {
		case imgSlots <- struct{}{}:
			defer func() { <-imgSlots }()
		case <-ctx.Done():
			jerr(w, 503, "busy")
			return
		}
		b, err = fetchImage(ctx, u)
		if err != nil {
			if r.Context().Err() == nil {
				imgBadMu.Lock()
				imgBad[u] = time.Now()
				imgBadMu.Unlock()
			}
			jerr(w, 502, "no image")
			return
		}
		_ = writeFileAtomic(f, b, 0o644)
	}
	w.Header().Set("Content-Type", imageType(b))
	w.Header().Set("Cache-Control", "max-age=604800")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'") // SVG без скриптов
	_, _ = w.Write(b)
}
