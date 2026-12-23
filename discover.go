package main

import (
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Подборка для главного экрана: случайные моды, ресурспаки и шейдеры Modrinth из середины рейтинга
// (не самые массовые), без оптимизации и библиотек. Кэш на сутки.

type discItem struct {
	Type        string `json:"type"`
	ID          string `json:"id"`
	Title       string `json:"title"`
	Author      string `json:"author"`
	Icon        string `json:"icon"`
	Downloads   int    `json:"downloads"`
	Description string `json:"description"`
}

type discCache struct {
	At     int64      `json:"at"`
	Loader string     `json:"loader"`
	Items  []discItem `json:"items"`
}

// discoverFetch: три запроса идут одновременно (мод, ресурспак, шейдер); если один не ответил — берём остальные.
func (a *App) discoverFetch(ctx context.Context, s Settings, loader string) ([]discItem, error) {
	types := []string{"mod", "resourcepack", "shader"}
	all := make([][]discItem, len(types))
	errs := make([]error, len(types))
	var wg sync.WaitGroup
	for i, typ := range types {
		wg.Add(1)
		go func(i int, typ string) {
			defer wg.Done()
			facets := [][]string{{"project_type:" + typ}}
			if typ == "mod" {
				if ml := mrLoaders(loader); len(ml) > 0 {
					var f []string
					for _, l := range ml {
						f = append(f, "categories:"+l)
					}
					facets = append(facets, f)
				}
			}
			fb, _ := json.Marshal(facets)
			var res struct {
				Hits []struct {
					ProjectID   string   `json:"project_id"`
					Title       string   `json:"title"`
					Description string   `json:"description"`
					IconURL     string   `json:"icon_url"`
					Author      string   `json:"author"`
					Downloads   int      `json:"downloads"`
					Categories  []string `json:"categories"`
				} `json:"hits"`
			}
			// небольшое смещение: глубокие страницы Modrinth отвечают медленно
			off := 20 + rand.Intn(160)
			p := fmt.Sprintf("/search?query=&facets=%s&limit=30&offset=%d&index=downloads", url.QueryEscape(string(fb)), off)
			cctx, cancel := context.WithTimeout(ctx, 12*time.Second)
			defer cancel()
			if err := mrGet(cctx, s, p, &res); err != nil {
				errs[i] = err
				return
			}
			var list []discItem
		hits:
			for _, d := range res.Hits {
				if d.IconURL == "" || d.Downloads <= 0 { // зеркала иногда отдают проекты без счётчика
					continue
				}
				for _, c := range d.Categories {
					if c == "optimization" || c == "library" {
						continue hits
					}
				}
				list = append(list, discItem{typ, d.ProjectID, d.Title, d.Author, d.IconURL, d.Downloads, d.Description})
			}
			rand.Shuffle(len(list), func(x, y int) { list[x], list[y] = list[y], list[x] })
			if len(list) > 30 {
				list = list[:30]
			}
			all[i] = list
		}(i, typ)
	}
	wg.Wait()
	var out []discItem
	for i := 0; ; i++ {
		added := false
		for _, l := range all {
			if i < len(l) {
				out = append(out, l[i])
				added = true
			}
		}
		if !added {
			break
		}
	}
	if len(out) == 0 {
		for _, e := range errs {
			if e != nil {
				return nil, e
			}
		}
	}
	return out, nil
}

func (a *App) discoverCache() discCache {
	var c discCache
	if b, err := os.ReadFile(a.path("cache", "discover.json")); err == nil {
		_ = json.Unmarshal(b, &c)
	}
	return c
}

var discBusy int32

// discoverRefresh обновляет кэш подборки (если он старше суток или сменился загрузчик).
func (a *App) discoverRefresh(force bool) {
	if !atomic.CompareAndSwapInt32(&discBusy, 0, 1) {
		return
	}
	defer atomic.StoreInt32(&discBusy, 0)
	s := a.settings()
	loader := s.eff().Loader
	if loader == "vanilla" {
		loader = ""
	}
	c := a.discoverCache()
	if !force && c.At > 0 && c.Loader == loader && len(c.Items) > 0 && time.Since(time.Unix(c.At, 0)) < 6*time.Hour {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	items, err := a.discoverFetch(ctx, s, loader)
	if err != nil || len(items) == 0 {
		return
	}
	file := a.path("cache", "discover.json")
	_ = os.MkdirAll(filepath.Dir(file), 0o755)
	b, _ := json.Marshal(discCache{At: time.Now().Unix(), Loader: loader, Items: items})
	_ = os.WriteFile(file, b, 0o644)
}

// hDiscover отдаёт кэш сразу (даже устаревший), а обновление идёт в фоне — главный экран не ждёт сеть.
func (a *App) hDiscover(w http.ResponseWriter, r *http.Request) {
	c := a.discoverCache()
	go a.discoverRefresh(r.URL.Query().Get("fresh") == "1" && time.Since(time.Unix(c.At, 0)) > 10*time.Minute)
	jw(w, map[string]any{"items": discPick(c.Items, 8), "loading": len(c.Items) == 0 && atomic.LoadInt32(&discBusy) == 1})
}

// discPick выбирает случайные n карточек каждого типа и чередует типы: при каждом запросе набор другой.
func discPick(items []discItem, n int) []discItem {
	by := map[string][]discItem{}
	var order []string
	for _, it := range items {
		if _, ok := by[it.Type]; !ok {
			order = append(order, it.Type)
		}
		by[it.Type] = append(by[it.Type], it)
	}
	for _, t := range order {
		l := by[t]
		rand.Shuffle(len(l), func(x, y int) { l[x], l[y] = l[y], l[x] })
		if len(l) > n {
			by[t] = l[:n]
		}
	}
	var out []discItem
	for i := 0; i < n; i++ {
		for _, t := range order {
			if i < len(by[t]) {
				out = append(out, by[t][i])
			}
		}
	}
	return out
}

// hImg отдаёт иконки Modrinth через лаунчер: быстрое зеркало и официальный CDN опрашиваются вместе, ответ кэшируется на диске.
func (a *App) hImg(w http.ResponseWriter, r *http.Request) {
	u := r.URL.Query().Get("u")
	if !strings.HasPrefix(u, "https://cdn.modrinth.com/") {
		jerr(w, 400, "bad url")
		return
	}
	sum := sha1.Sum([]byte(u))
	f := a.path("cache", "img", hex.EncodeToString(sum[:])+".bin")
	b, err := os.ReadFile(f)
	if err != nil {
		ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
		defer cancel()
		urls := urlsWithMirrors(u)
		type res struct {
			b   []byte
			err error
		}
		ch := make(chan res, len(urls))
		for _, x := range urls {
			go func(x string) {
				resp, err := httpGet(ctx, x)
				if err != nil {
					ch <- res{nil, err}
					return
				}
				defer resp.Body.Close()
				bb, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
				ch <- res{bb, err}
			}(x)
		}
		for range urls {
			x := <-ch
			if x.err == nil && len(x.b) > 16 {
				b = x.b
				break
			}
		}
		if len(b) == 0 {
			jerr(w, 502, "no image")
			return
		}
		_ = os.MkdirAll(filepath.Dir(f), 0o755)
		_ = os.WriteFile(f, b, 0o644)
	}
	ct := http.DetectContentType(b)
	if bytes.Contains(b[:min(len(b), 256)], []byte("<svg")) {
		ct = "image/svg+xml"
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "max-age=604800")
	_, _ = w.Write(b)
}

// hSavePNG сохраняет картинку итогов (data-URL) в «Изображения» (или «Загрузки») и открывает папку.
func (a *App) hSavePNG(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Data string `json:"data"`
		Name string `json:"name"`
	}
	if err := readBody(r, &b); err != nil {
		jerr(w, 400, err.Error())
		return
	}
	i := strings.Index(b.Data, "base64,")
	if !strings.HasPrefix(b.Data, "data:image/png") || i < 0 {
		jerr(w, 400, "bad image")
		return
	}
	raw, err := base64.StdEncoding.DecodeString(b.Data[i+7:])
	if err != nil || len(raw) > 20<<20 {
		jerr(w, 400, "bad image")
		return
	}
	home, _ := os.UserHomeDir()
	dir := filepath.Join(home, "Pictures")
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		dir = filepath.Join(home, "Downloads")
	}
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		dir = a.path()
	}
	name := "Mobilix-" + time.Now().Format("2006-01-02") + ".png"
	p := filepath.Join(dir, name)
	if err := os.WriteFile(p, raw, 0o644); err != nil {
		jerr(w, 500, err.Error())
		return
	}
	openPath(dir)
	jw(w, map[string]any{"ok": true, "path": p})
}
