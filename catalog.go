package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// cfKey подставляется при сборке: -ldflags "-X main.cfKey=...". В репозитории ключа нет.
var cfKey = ""

var typeDirs = map[string]string{"mod": "mods", "resourcepack": "resourcepacks", "shader": "shaderpacks", "datapack": "datapacks", "modpack": ""}

// shortErr убирает из сетевой ошибки длинный URL запроса.
func shortErr(err error) string {
	var ue *url.Error
	if errors.As(err, &ue) {
		err = ue.Err
	}
	return err.Error()
}

func getJSONNoMirror(ctx context.Context, u string, v any) error {
	resp, err := httpGet(ctx, u)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	return json.NewDecoder(resp.Body).Decode(v)
}

// ---------- индекс установленного ----------
// В папке каждой установки лежит mobilix-index.json: что и откуда поставлено. По нему каталог помнит «Установлено».

type idxEntry struct {
	Name  string   `json:"name"`
	Type  string   `json:"type"`
	World string   `json:"world,omitempty"`
	Files []string `json:"files"` // пути относительно папки игры
}

var idxMu sync.Mutex

func idxFile(gdir string) string { return filepath.Join(gdir, "mobilix-index.json") }

func readIdx(gdir string) map[string]idxEntry {
	m := map[string]idxEntry{}
	if b, err := os.ReadFile(idxFile(gdir)); err == nil {
		_ = json.Unmarshal(b, &m)
	}
	return m
}

func (a *App) idxUpdate(gdir string, mut func(map[string]idxEntry)) {
	idxMu.Lock()
	defer idxMu.Unlock()
	m := readIdx(gdir)
	mut(m)
	for k, e := range m { // убираем записи, файлы которых удалены вручную
		alive := false
		for _, f := range e.Files {
			if _, err := os.Stat(filepath.Join(gdir, filepath.FromSlash(f))); err == nil {
				alive = true
			}
		}
		if !alive {
			delete(m, k)
		}
	}
	_ = writeJSON(idxFile(gdir), m, true, 0o644)
}

func idxKey(src, typ, id, world string) string {
	k := src + ":" + typ + ":" + id
	if world != "" {
		k += ":" + world
	}
	return k
}

// ---------- загрузчики в фильтрах ----------

func mrLoaders(l string) []string {
	switch l {
	case "fabric":
		return []string{"fabric"}
	case "quilt":
		return []string{"quilt", "fabric"}
	case "forge":
		return []string{"forge"}
	case "neoforge":
		return []string{"neoforge"}
	}
	return nil
}

func cfLoader(l string) int {
	switch l {
	case "forge":
		return 1
	case "fabric", "quilt":
		return 4
	case "neoforge":
		return 6
	}
	return 0
}

var cfClass = map[string]int{"mod": 6, "modpack": 4471, "resourcepack": 12, "shader": 6552, "datapack": 6945}

type hit struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Icon        string `json:"icon"`
	Author      string `json:"author"`
	Downloads   int    `json:"downloads"`
	Installed   bool   `json:"installed"`
	Installing  bool   `json:"installing"`
}

// ---------- CurseForge ----------

func cfDo(ctx context.Context, method, path string, body any, v any) error {
	if cfKey == "" {
		return errors.New("CurseForge: no API key in this build")
	}
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, "https://api.curseforge.com/v1"+path, rd)
	if err != nil {
		return err
	}
	req.Header.Set("x-api-key", cfKey)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "Mobilix-PC/"+appVersion)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := httpc.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("CurseForge HTTP %d", resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(v)
}

type cfFile struct {
	ID          int    `json:"id"`
	ModID       int    `json:"modId"`
	FileName    string `json:"fileName"`
	DownloadURL string `json:"downloadUrl"`
	Hashes      []struct {
		Value string `json:"value"`
		Algo  int    `json:"algo"`
	} `json:"hashes"`
	Dependencies []struct {
		ModID int `json:"modId"`
		Rel   int `json:"relationType"`
	} `json:"dependencies"`
}

func (f cfFile) url() string {
	if f.DownloadURL != "" {
		return f.DownloadURL
	}
	return fmt.Sprintf("https://edge.forgecdn.net/files/%d/%d/%s", f.ID/1000, f.ID%1000, url.PathEscape(f.FileName))
}

func (f cfFile) sha1() string {
	for _, h := range f.Hashes {
		if h.Algo == 1 {
			return strings.ToLower(h.Value)
		}
	}
	return ""
}

// ---------- поиск ----------

func cleanIDs(s string) string {
	var out []string
	for _, x := range strings.Split(s, ",") {
		if _, err := strconv.Atoi(strings.TrimSpace(x)); err == nil {
			out = append(out, strings.TrimSpace(x))
		}
	}
	return strings.Join(out, ",")
}

var (
	cfCatMu sync.Mutex
	cfCatC  = map[string][]byte{}
)

// hCfCats отдаёт категории CurseForge выбранного класса (мобы, оружие, оптимизация…).
func (a *App) hCfCats(w http.ResponseWriter, r *http.Request) {
	typ := r.URL.Query().Get("type")
	cl := cfClass[typ]
	if cl == 0 {
		jw(w, map[string]any{"cats": []any{}})
		return
	}
	key := strconv.Itoa(cl)
	cfCatMu.Lock()
	b, ok := cfCatC[key]
	cfCatMu.Unlock()
	if !ok {
		var res struct {
			Data []struct {
				ID    int    `json:"id"`
				Name  string `json:"name"`
				Class int    `json:"classId"`
				Top   int    `json:"parentCategoryId"`
			} `json:"data"`
		}
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		if err := cfDo(ctx, "GET", "/categories?gameId=432&classId="+key, nil, &res); err != nil {
			jw(w, map[string]any{"cats": []any{}})
			return
		}
		type c struct {
			ID   int    `json:"id"`
			Name string `json:"name"`
		}
		var out []c
		for _, d := range res.Data {
			if d.Top == cl { // только верхний уровень внутри класса
				out = append(out, c{d.ID, d.Name})
			}
		}
		b, _ = json.Marshal(map[string]any{"cats": out})
		cfCatMu.Lock()
		cfCatC[key] = b
		cfCatMu.Unlock()
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(b)
}

// ---------- выдача ----------

// warmCatalog заранее загружает первые страницы каталога, чтобы он открывался сразу.
func (a *App) warmCatalog() {
	s := a.settings()
	e := a.catEff(s, "")
	for _, typ := range []string{"mod", "modpack", "resourcepack", "shader"} {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		_, _ = mrSearch(ctx, s, "", mrFacets(typ, e.MC, e.Loader, nil), 0, 20)
		cancel()
	}
}

// installed — есть ли проект в папке игры (запись в индексе и хотя бы один файл на диске).
func installedIDs(gdir, src, typ string) map[string]bool {
	out := map[string]bool{}
	prefix := idxKey(src, typ, "", "")
	for k, e := range readIdx(gdir) {
		if !strings.HasPrefix(k, prefix) || !idxAlive(gdir, e) {
			continue
		}
		id, _, _ := strings.Cut(k[len(prefix):], ":")
		out[id] = true
	}
	return out
}

func idxAlive(gdir string, e idxEntry) bool {
	for _, f := range e.Files {
		if _, err := os.Stat(filepath.Join(gdir, filepath.FromSlash(f))); err == nil {
			return true
		}
	}
	return false
}

// markHits проставляет состояние кнопок (не кэшируется: меняется в любой момент).
func (a *App) markHits(hits []hit, gdir, src, typ string) {
	have := installedIDs(gdir, src, typ)
	for i := range hits {
		key := jobKey(src, typ, hits[i].ID, "")
		hits[i].Installed = have[hits[i].ID] || typ == "modpack" && a.packHave(key)
		catJobs.Lock()
		hits[i].Installing = catJobs.m[key].state == "busy"
		catJobs.Unlock()
	}
}

func (a *App) hCatSearch(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	typ := q.Get("type")
	if _, ok := typeDirs[typ]; !ok {
		typ = "mod"
	}
	s := a.settings()
	src := q.Get("src")
	if src == "" {
		src = s.ModSource
	}
	e := a.catEff(s, q.Get("build"))
	off, _ := strconv.Atoi(q.Get("offset"))
	off = max(off, 0)
	filter := q.Get("filter") == "1" && e.MC != ""
	query := strings.TrimSpace(q.Get("q"))
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	hits := []hit{}
	total, got := 0, 0
	if src == "curseforge" {
		v := url.Values{}
		v.Set("gameId", "432")
		v.Set("classId", strconv.Itoa(cfClass[typ]))
		v.Set("searchFilter", query)
		v.Set("pageSize", "20")
		v.Set("index", strconv.Itoa(off))
		if query == "" {
			v.Set("sortField", "2") // без запроса — по популярности
			v.Set("sortOrder", "desc")
		}
		if ids := cleanIDs(q.Get("cats")); ids != "" {
			v.Set("categoryIds", "["+ids+"]")
		}
		if filter {
			v.Set("gameVersion", e.MC)
			if m := cfLoader(e.Loader); m > 0 && typ == "mod" {
				v.Set("modLoaderType", strconv.Itoa(m))
			}
		}
		var res struct {
			Data []struct {
				ID        int     `json:"id"`
				Name      string  `json:"name"`
				Summary   string  `json:"summary"`
				Downloads float64 `json:"downloadCount"`
				Logo      struct {
					ThumbnailURL string `json:"thumbnailUrl"`
				} `json:"logo"`
				Authors []struct {
					Name string `json:"name"`
				} `json:"authors"`
			} `json:"data"`
			Pagination struct {
				Total int `json:"totalCount"`
			} `json:"pagination"`
		}
		if err := cfDo(ctx, "GET", "/mods/search?"+v.Encode(), nil, &res); err != nil {
			jerr(w, 502, a.tr("CurseForge недоступен: ", "CurseForge unavailable: ")+err.Error())
			return
		}
		for _, d := range res.Data {
			h := hit{ID: strconv.Itoa(d.ID), Title: d.Name, Description: d.Summary, Icon: d.Logo.ThumbnailURL, Downloads: int(d.Downloads)}
			if len(d.Authors) > 0 {
				h.Author = d.Authors[0].Name
			}
			hits = append(hits, h)
		}
		total, got = res.Pagination.Total, len(res.Data)
	} else {
		mc := ""
		if filter {
			mc = e.MC
		}
		page, err := mrSearch(ctx, s, query, mrFacets(typ, mc, e.Loader, strings.Split(q.Get("cats"), ",")), off, 20)
		if err != nil {
			jerr(w, 502, a.tr("Modrinth недоступен: ", "Modrinth unavailable: ")+err.Error())
			return
		}
		for _, d := range page.Hits {
			hits = append(hits, hit{ID: d.ProjectID, Title: d.Title, Description: d.Description, Icon: d.IconURL, Author: d.Author, Downloads: d.Downloads})
		}
		total, got = page.Total, len(page.Hits)
	}
	a.markHits(hits, a.gameDirE(e), src, typ)
	jw(w, map[string]any{"hits": hits, "total": total, "next": off + got, "cf": cfKey != ""})
}

// ---------- установка ----------

type fileRef struct{ url, name, sha1 string }

// pickFile выбирает файл проекта под версию и загрузчик и список обязательных зависимостей.
func (a *App) pickFile(ctx context.Context, s Settings, e Eff, src, id, typ string) (fileRef, []string, error) {
	noFile := errors.New(a.tr("Нет файла для версии ", "No file for version ") + e.MC)
	if src == "curseforge" {
		v := url.Values{}
		v.Set("pageSize", "1")
		if typ != "modpack" {
			v.Set("gameVersion", e.MC)
		}
		if m := cfLoader(e.Loader); m > 0 && typ == "mod" {
			v.Set("modLoaderType", strconv.Itoa(m))
		}
		var res struct {
			Data []cfFile `json:"data"`
		}
		if err := cfDo(ctx, "GET", "/mods/"+url.PathEscape(id)+"/files?"+v.Encode(), nil, &res); err != nil {
			return fileRef{}, nil, err
		}
		if len(res.Data) == 0 {
			return fileRef{}, nil, noFile
		}
		f := res.Data[0]
		return fileRef{f.url(), f.FileName, f.sha1()}, cfDeps(f), nil
	}
	mc := e.MC
	if typ == "modpack" {
		mc = ""
		noFile = errors.New(a.tr("У сборки нет файлов", "The modpack has no files"))
	}
	loaders := mrVersionLoaders(typ, e.Loader)
	if typ == "mod" && len(loaders) == 0 {
		return fileRef{}, nil, errors.New(a.tr("Для модов нужен Fabric, Forge, NeoForge или Quilt", "Mods need Fabric, Forge, NeoForge or Quilt"))
	}
	vers, err := mrVersions(ctx, s, id, mc, loaders)
	if err != nil {
		return fileRef{}, nil, err
	}
	// ресурспаки и шейдеры часто не отмечены новой версией игры, но работают с ней
	if len(vers) == 0 && (typ == "resourcepack" || typ == "shader") {
		if vers, err = mrVersions(ctx, s, id, "", loaders); err != nil {
			return fileRef{}, nil, err
		}
	}
	v, ok := mrBest(vers, loaders)
	if !ok {
		return fileRef{}, nil, noFile
	}
	return mrRef(ctx, s, v)
}

func cfDeps(f cfFile) []string {
	var deps []string
	for _, d := range f.Dependencies {
		if d.Rel == 3 {
			deps = append(deps, strconv.Itoa(d.ModID))
		}
	}
	return deps
}

func mrRef(ctx context.Context, s Settings, v mrVersion) (fileRef, []string, error) {
	f, ok := v.file()
	if !ok {
		return fileRef{}, nil, errors.New("Modrinth: no files")
	}
	var deps []string
	for _, d := range v.Dependencies {
		if d.Type != "required" {
			continue
		}
		id := d.ProjectID
		if id == "" && d.VersionID != "" { // указана только версия зависимости
			var dv mrVersion
			if err := mr.get(ctx, s, "/version/"+url.PathEscape(d.VersionID), &dv); err == nil {
				id = dv.ProjectID
			}
		}
		if id != "" {
			if d.VersionID != "" {
				id += "@" + d.VersionID // автор указал версию зависимости
			}
			deps = append(deps, id)
		}
	}
	return fileRef{f.URL, f.Filename, f.Hashes.SHA1}, deps, nil
}

// установки в одну папку игры идут по очереди: общие зависимости не качаются дважды одновременно
var installLocks sync.Map

// installProject ставит проект и обязательные зависимости. Старый файл того же проекта удаляется после загрузки нового.
// warn — зависимости, которые поставить не удалось.
func (a *App) installProject(ctx context.Context, s Settings, e Eff, src, id, typ, world, fileID string) (files, warn []string, err error) {
	gdir := a.gameDirE(e)
	lk, _ := installLocks.LoadOrStore(gdir, &sync.Mutex{})
	lk.(*sync.Mutex).Lock()
	defer lk.(*sync.Mutex).Unlock()

	rel := typeDirs[typ]
	if typ == "datapack" {
		if world == "" || world != filepath.Base(world) || world == ".." {
			return nil, nil, errors.New(a.tr("Выберите мир для датапака", "Pick a world for the datapack"))
		}
		rel = "saves/" + world + "/datapacks"
	}
	seen := map[string]bool{}
	var one func(id, typ, fileID string, depth int) error
	one = func(id, typ, fileID string, depth int) error {
		seen[id] = true
		var f fileRef
		var deps []string
		var err error
		if fileID != "" {
			f, deps, err = a.pickExact(ctx, s, src, id, fileID)
		} else {
			f, deps, err = a.pickFile(ctx, s, e, src, id, typ)
		}
		if err != nil {
			return err
		}
		name := filepath.Base(f.name)
		if name == "." || name == ".." || name == string(filepath.Separator) {
			return errors.New("bad file name")
		}
		dest := filepath.Join(gdir, filepath.FromSlash(rel), name)
		_, statErr := os.Stat(dest)
		if err := a.fetchFile(ctx, f.url, dest, f.sha1, 0, nil); err != nil {
			return err
		}
		path := rel + "/" + name
		k := idxKey(src, typ, id, world)
		if typ == "mod" {
			if err := a.replaceMod(gdir, k, name, statErr != nil); err != nil {
				return err
			}
		}
		a.idxUpdate(gdir, func(m map[string]idxEntry) {
			for _, old := range m[k].Files {
				if typ != "mod" && old != path && strings.HasPrefix(old, rel+"/") && !strings.Contains(old, "..") {
					_ = os.Remove(filepath.Join(gdir, filepath.FromSlash(old)))
				}
			}
			m[k] = idxEntry{Name: name, Type: typ, World: world, Files: []string{path}}
		})
		files = append(files, name)
		if typ != "mod" || depth >= 4 {
			return nil
		}
		for _, dep := range deps {
			d, pin, _ := strings.Cut(dep, "@")
			if seen[d] {
				continue
			}
			have := installedIDs(gdir, src, "mod")[d]
			if pin != "" && !a.pinUsable(ctx, s, e, pin) {
				pin = ""
			}
			if have && (pin == "" || a.hasExactly(ctx, s, gdir, src, d, pin)) {
				continue
			}
			if err := one(d, "mod", pin, depth+1); err != nil {
				warn = append(warn, d+": "+err.Error())
			}
		}
		return nil
	}
	err = one(id, typ, fileID, 0)
	return files, warn, err
}

// replaceMod проверяет новый jar перед заменой старых: если старую версию требует другой мод, остаётся она.
// Заодно убирает поставленные вручную копии того же мода — два jar с одним id не дают игре запуститься.
func (a *App) replaceMod(gdir, key, name string, isNew bool) error {
	mods := filepath.Join(gdir, "mods")
	jars := modJars(mods)
	meta, ok := jars[name]
	old := map[string]bool{}
	for _, f := range readIdx(gdir)[key].Files {
		if n, found := strings.CutPrefix(f, "mods/"); found && n != name && n == filepath.Base(n) {
			old[n] = true
		}
	}
	if ok {
		for n, m := range jars {
			if n != name && m.ID == meta.ID {
				old[n] = true
			}
		}
		skip := map[string]bool{name: true}
		for n := range old {
			skip[n] = true
		}
		for n := range old {
			m, have := jars[n]
			if !have {
				continue
			}
			if by := neededBy(jars, meta.ID, m.Version, meta.Version, skip); len(by) > 0 {
				if isNew {
					_ = os.Remove(filepath.Join(mods, name))
				}
				return errors.New(a.tr("Оставлена старая версия "+m.Version+": её требует ", "Kept old version "+m.Version+": required by ") + strings.Join(by, ", "))
			}
		}
	}
	for n := range old {
		_ = os.Remove(filepath.Join(mods, n))
	}
	return nil
}

func (a *App) pinUsable(ctx context.Context, s Settings, e Eff, pin string) bool {
	var v mrVersion
	return mr.get(ctx, s, "/version/"+url.PathEscape(pin), &v) == nil && pinFits(v, e.MC, mrLoaders(e.Loader))
}

// hasExactly — стоит ли уже именно эта версия зависимости.
func (a *App) hasExactly(ctx context.Context, s Settings, gdir, src, id, pin string) bool {
	var v mrVersion
	if src != "modrinth" || mr.get(ctx, s, "/version/"+url.PathEscape(pin), &v) != nil {
		return true
	}
	f, ok := v.file()
	for _, p := range projectFiles(gdir, id, "", "mod") {
		if ok && fileOK(p, 0, f.Hashes.SHA1) {
			return true
		}
	}
	return false
}

// фоновые установки из каталога: не привязаны к запросу и не отменяются при смене вкладки
type catJob struct {
	state string // busy | done | warn:… | error:…
	at    time.Time
}

var catJobs = struct {
	sync.Mutex
	m map[string]catJob
}{m: map[string]catJob{}}

func jobKey(src, typ, id, world string) string { return idxKey(src, typ, id, world) }

// jobStart занимает задачу; false — такая уже идёт.
func jobStart(key string) bool {
	catJobs.Lock()
	defer catJobs.Unlock()
	if catJobs.m[key].state == "busy" {
		return false
	}
	catJobs.m[key] = catJob{"busy", time.Now()}
	return true
}

func jobEnd(key, state string) {
	catJobs.Lock()
	catJobs.m[key] = catJob{state, time.Now()}
	catJobs.Unlock()
}

// hCatActive: готовые задачи живут минуту, чтобы их увидели все, кто следит.
func (a *App) hCatActive(w http.ResponseWriter, r *http.Request) {
	catJobs.Lock()
	out := map[string]string{}
	for k, v := range catJobs.m {
		if v.state != "busy" && time.Since(v.at) > time.Minute {
			delete(catJobs.m, k)
			continue
		}
		out[k] = v.state
	}
	catJobs.Unlock()
	jw(w, out)
}

func (a *App) hCatInstall(w http.ResponseWriter, r *http.Request) {
	var b struct{ ID, Type, Src, World, Name, Icon, Build, FileID string }
	if readBody(r, &b) != nil || b.ID == "" {
		jerr(w, 400, "bad request")
		return
	}
	if _, ok := typeDirs[b.Type]; !ok {
		b.Type = "mod"
	}
	s := a.settings()
	if b.Src == "" {
		b.Src = s.ModSource
	}
	if b.Type == "modpack" {
		key := jobKey(b.Src, b.Type, b.ID, "")
		if !jobStart(key) {
			jw(w, map[string]any{"queued": true})
			return
		}
		a.enqueue(key, "pack", func(ctx context.Context) error {
			before := map[string]bool{}
			for _, x := range a.settings().Builds {
				before[x.ID] = true
			}
			err := a.installModpack(ctx, b.Src, b.ID, b.Name, b.Icon)
			if err != nil {
				jobEnd(key, "error:"+err.Error())
				return err
			}
			for _, x := range a.settings().Builds {
				if !before[x.ID] {
					a.packMark(key, x.ID)
				}
			}
			jobEnd(key, "done")
			return nil
		})
		jw(w, map[string]any{"queued": true, "pack": true})
		return
	}
	e := a.catEff(s, b.Build)
	if e.MC == "" {
		jerr(w, 400, a.tr("Сначала выберите версию игры", "Pick a game version first"))
		return
	}
	key := jobKey(b.Src, b.Type, b.ID, b.World)
	if !jobStart(key) {
		jw(w, map[string]any{"queued": true})
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
		defer cancel()
		files, warn, err := a.installProject(ctx, s, e, b.Src, b.ID, b.Type, b.World, b.FileID)
		switch {
		case err != nil:
			jobEnd(key, "error:"+err.Error())
			a.lg.add("[Mobilix] " + a.tr("Каталог: ", "Catalog: ") + err.Error())
		case len(warn) > 0:
			msg := a.tr("Установлено, но без части зависимостей: ", "Installed, but some dependencies are missing: ") + strings.Join(warn, "; ")
			jobEnd(key, "warn:"+msg)
			a.lg.add("[Mobilix] " + msg)
		default:
			jobEnd(key, "done")
			a.lg.add("[Mobilix] " + a.tr("Установлено: ", "Installed: ") + strings.Join(files, ", "))
		}
	}()
	jw(w, map[string]any{"queued": true})
}

// hCatInstalled: файлы в папке выбранной установки (в т. ч. поставленные вручную).
func (a *App) hCatInstalled(w http.ResponseWriter, r *http.Request) {
	typ := r.URL.Query().Get("type")
	if _, ok := typeDirs[typ]; !ok || typeDirs[typ] == "" {
		typ = "mod"
	}
	gdir := a.gameDirE(a.settings().effFor(r.URL.Query().Get("build")))
	out := []map[string]any{}
	add := func(dir, world string) {
		ents, _ := os.ReadDir(dir)
		for _, e := range ents {
			if strings.HasSuffix(e.Name(), ".part") || strings.HasPrefix(e.Name(), ".") {
				continue
			}
			if e.IsDir() && typ != "shader" && typ != "resourcepack" && typ != "datapack" {
				continue
			}
			info, _ := e.Info()
			out = append(out, map[string]any{"name": e.Name(), "size": info.Size(), "world": world})
		}
	}
	if typ == "datapack" {
		ws, _ := os.ReadDir(filepath.Join(gdir, "saves"))
		for _, w := range ws {
			if w.IsDir() {
				add(filepath.Join(gdir, "saves", w.Name(), "datapacks"), w.Name())
			}
		}
	} else {
		add(filepath.Join(gdir, typeDirs[typ]), "")
	}
	jw(w, map[string]any{"files": out})
}

func (a *App) hCatRemove(w http.ResponseWriter, r *http.Request) {
	var b struct{ Type, Name, World, Build string }
	if readBody(r, &b) != nil || b.Name == "" || b.Name != filepath.Base(b.Name) || b.World != filepath.Base(b.World) && b.World != "" {
		jerr(w, 400, "bad request")
		return
	}
	if _, ok := typeDirs[b.Type]; !ok || typeDirs[b.Type] == "" {
		jerr(w, 400, "bad type")
		return
	}
	gdir := a.gameDirE(a.settings().effFor(b.Build))
	rel := typeDirs[b.Type]
	if b.Type == "datapack" {
		if b.World == "" {
			jerr(w, 400, "world?")
			return
		}
		rel = "saves/" + b.World + "/datapacks"
	}
	_ = os.RemoveAll(filepath.Join(gdir, filepath.FromSlash(rel), b.Name))
	a.idxUpdate(gdir, func(map[string]idxEntry) {})
	jw(w, map[string]any{"ok": true})
}

func (a *App) hWorlds(w http.ResponseWriter, r *http.Request) {
	ents, _ := os.ReadDir(filepath.Join(a.gameDirE(a.settings().effFor(r.URL.Query().Get("build"))), "saves"))
	out := []string{}
	for _, e := range ents {
		if e.IsDir() {
			out = append(out, e.Name())
		}
	}
	jw(w, map[string]any{"worlds": out})
}

type fileIDKey struct{}

// pickExact — файл, выбранный пользователем вручную.
func (a *App) pickExact(ctx context.Context, s Settings, src, id, fid string) (fileRef, []string, error) {
	if src == "curseforge" {
		var res struct {
			Data cfFile `json:"data"`
		}
		if err := cfDo(ctx, "GET", "/mods/"+url.PathEscape(id)+"/files/"+url.PathEscape(fid), nil, &res); err != nil {
			return fileRef{}, nil, err
		}
		f := res.Data
		return fileRef{f.url(), f.FileName, f.sha1()}, cfDeps(f), nil
	}
	var v mrVersion
	if err := mr.get(ctx, s, "/version/"+url.PathEscape(fid), &v); err != nil {
		return fileRef{}, nil, err
	}
	return mrRef(ctx, s, v)
}

// hCatFiles: список файлов проекта для ручного выбора.
func (a *App) hCatFiles(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	typ := q.Get("type")
	if _, ok := typeDirs[typ]; !ok {
		typ = "mod"
	}
	s := a.settings()
	src := q.Get("src")
	if src == "" {
		src = s.ModSource
	}
	e := a.catEff(s, q.Get("build"))
	strict := q.Get("strict") == "1" && e.MC != "" && typ != "modpack"
	id := q.Get("id")
	if id == "" {
		jerr(w, 400, "bad request")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	type item struct {
		ID      string   `json:"id"`
		Name    string   `json:"name"`
		Ver     string   `json:"ver"`
		Kind    string   `json:"kind"`
		MC      []string `json:"mc"`
		Loaders []string `json:"loaders"`
	}
	out := []item{}
	if src == "curseforge" {
		v := url.Values{}
		v.Set("pageSize", "50")
		if strict {
			v.Set("gameVersion", e.MC)
			if m := cfLoader(e.Loader); m > 0 && typ == "mod" {
				v.Set("modLoaderType", strconv.Itoa(m))
			}
		}
		var res struct {
			Data []struct {
				cfFile
				DisplayName string   `json:"displayName"`
				GameVers    []string `json:"gameVersions"`
			} `json:"data"`
		}
		if err := cfDo(ctx, "GET", "/mods/"+url.PathEscape(id)+"/files?"+v.Encode(), nil, &res); err != nil {
			jerr(w, 502, err.Error())
			return
		}
		for _, d := range res.Data {
			it := item{ID: strconv.Itoa(d.ID), Name: d.FileName, Ver: d.DisplayName}
			for _, g := range d.GameVers {
				if len(g) > 0 && g[0] >= '0' && g[0] <= '9' {
					it.MC = append(it.MC, g)
				} else {
					it.Loaders = append(it.Loaders, g)
				}
			}
			out = append(out, it)
		}
	} else {
		mc := ""
		var loaders []string
		if typ == "datapack" {
			loaders = []string{"datapack"}
		}
		if strict {
			mc, loaders = e.MC, mrVersionLoaders(typ, e.Loader)
		}
		vers, err := mrVersions(ctx, s, id, mc, loaders)
		if err == nil && len(vers) == 0 && strict && (typ == "resourcepack" || typ == "shader") {
			vers, err = mrVersions(ctx, s, id, "", loaders)
		}
		if err != nil {
			jerr(w, 502, a.tr("Modrinth недоступен: ", "Modrinth unavailable: ")+err.Error())
			return
		}
		for _, d := range vers {
			if f, ok := d.file(); ok {
				mcs := append([]string(nil), d.GameVersions...)
				for i, j := 0, len(mcs)-1; i < j; i, j = i+1, j-1 { // новые версии игры первыми
					mcs[i], mcs[j] = mcs[j], mcs[i]
				}
				out = append(out, item{d.ID, f.Filename, d.VersionNum, d.Kind, mcs, d.Loaders})
			}
		}
	}
	if len(out) > 100 {
		out = out[:100]
	}
	jw(w, map[string]any{"files": out})
}

// сборки, установленные из каталога: ключ проекта -> id сборки (чтобы кнопка не возвращалась в «Установить»)
var packsMu sync.Mutex

func (a *App) packsMap() map[string]string {
	m := map[string]string{}
	if b, err := os.ReadFile(a.path("catalog-packs.json")); err == nil {
		_ = json.Unmarshal(b, &m)
	}
	return m
}

func (a *App) packMark(key, buildID string) {
	packsMu.Lock()
	defer packsMu.Unlock()
	m := a.packsMap()
	m[key] = buildID
	_ = writeJSON(a.path("catalog-packs.json"), m, false, 0o644)
}

func (a *App) packHave(key string) bool {
	packsMu.Lock()
	id := a.packsMap()[key]
	packsMu.Unlock()
	if id == "" {
		return false
	}
	for _, b := range a.settings().Builds {
		if b.ID == id {
			return true
		}
	}
	return false
}

// catEff — установка для каталога: с включённым Corelix (чистая Vanilla + бандл) каталог ведёт себя как для Fabric:
// показываются и ставятся моды Fabric.
func (a *App) catEff(s Settings, build string) Eff {
	e := s.effFor(build)
	if build == "" && s.Corelix && (e.Loader == "" || e.Loader == "vanilla") && e.MC != "" && a.corelixSupported(e.MC) {
		e.Loader = "fabric"
	}
	return e
}
