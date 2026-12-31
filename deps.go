package main

// Дерево зависимостей проекта Modrinth: один уровень за запрос, ветки открываются по щелчку.

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type depNode struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Icon    string `json:"icon"`
	Type    string `json:"type"` // вид проекта: mod, shader, …
	Rel     string `json:"rel"`  // required | optional | incompatible
	Version string `json:"version"`
	Ver     string `json:"ver"`
	Pinned  bool   `json:"pinned"` // автор указал именно эту версию
	Note    string `json:"note"`   // пояснение под названием
	State   string `json:"state"`  // installed | other (стоит другая версия) | missing | none (нет версии под игру) | noloader (ванильной игре моды не поставить)
}

// pinFits — подходит ли указанная автором версия под выбранную игру и загрузчик.
func pinFits(v mrVersion, mc string, loaders []string) bool {
	has := func(list []string, want ...string) bool {
		for _, a := range list {
			for _, b := range want {
				if a == b {
					return true
				}
			}
		}
		return false
	}
	return has(v.GameVersions, mc) && (len(loaders) == 0 || has(v.Loaders, loaders...))
}

func normID(s string) string {
	return strings.NewReplacer("-", "", "_", "").Replace(strings.ToLower(s))
}

// shaderReader — мод, без которого шейдер не включится. Modrinth не пишет его в зависимости,
// а только в «загрузчиках» версии шейдера (iris, optifine, canvas). Пусто — ридер не нужен.
func shaderReader(shader []string, loader string) string {
	has := map[string]bool{}
	for _, l := range shader {
		has[l] = true
	}
	switch {
	case len(shader) == 0 || has["iris"] || has["optifine"]:
		if loader == "forge" {
			return "oculus" // порт Iris на Forge
		}
		return "iris"
	case has["canvas"]:
		return "canvas"
	}
	return ""
}

// packNeeds — моды, без которых ресурспак не заработает. Modrinth обычно не пишет их в зависимости
// (Fresh Animations тоже), поэтому смотрим на описание проекта.
func packNeeds(body string) []string {
	b := strings.ToLower(body)
	has := func(marks ...string) bool {
		for _, m := range marks {
			if strings.Contains(b, m) {
				return true
			}
		}
		return false
	}
	var out []string
	if has("mod/entity-model-features", "entity model features") {
		out = append(out, "entity-model-features", "entitytexturefeatures") // EMF без ETF не бывает
	} else if has("mod/entitytexturefeatures", "entity texture features") {
		out = append(out, "entitytexturefeatures")
	}
	if has("mod/continuity", "requires continuity") {
		out = append(out, "continuity")
	}
	if has("mod/cit-resewn", "requires cit resewn") {
		out = append(out, "cit-resewn")
	}
	return out
}

// projectFiles — файлы, которыми проект уже стоит в папке игры (по индексу и по id мода, если ставили вручную).
func projectFiles(gdir, id, slug, typ string) []string {
	var out []string
	for _, f := range readIdx(gdir)[idxKey("modrinth", typ, id, "")].Files {
		if _, err := os.Stat(filepath.Join(gdir, filepath.FromSlash(f))); err == nil {
			out = append(out, filepath.Join(gdir, filepath.FromSlash(f)))
		}
	}
	if len(out) == 0 && typ == "mod" && slug != "" {
		for name, m := range modJars(filepath.Join(gdir, "mods")) {
			if normID(m.ID) == normID(slug) {
				out = append(out, filepath.Join(gdir, "mods", name))
			}
		}
	}
	return out
}

func (a *App) depTree(ctx context.Context, s Settings, e Eff, id, typ, vid string) (string, []depNode, error) {
	gdir := a.gameDirE(e)
	loadersFor := func(t string) []string { return mrVersionLoaders(t, e.Loader) }
	var root mrVersion
	if vid != "" {
		if err := mr.get(ctx, s, "/version/"+url.PathEscape(vid), &root); err != nil {
			return "", nil, err
		}
	} else {
		vers, err := mrVersions(ctx, s, id, e.MC, loadersFor(typ))
		if err != nil {
			return "", nil, err
		}
		// ресурспаки и шейдеры часто не отмечены новой версией игры — как и при установке
		if len(vers) == 0 && (typ == "resourcepack" || typ == "shader") {
			if vers, err = mrVersions(ctx, s, id, "", loadersFor(typ)); err != nil {
				return "", nil, err
			}
		}
		var ok bool
		if root, ok = mrBest(vers, loadersFor(typ)); !ok {
			return "", nil, errors.New(a.tr("Нет файла для версии ", "No file for version ") + e.MC)
		}
	}
	// то, чего нет в списке автора: шейдеридер и моды, нужные ресурспаку
	var extra []string
	switch typ {
	case "shader":
		if slug := shaderReader(root.Loaders, e.Loader); slug != "" {
			extra = []string{slug}
		}
	case "resourcepack":
		var p struct {
			Body string `json:"body"`
		}
		if mr.get(ctx, s, "/project/"+url.PathEscape(id), &p) == nil {
			extra = packNeeds(p.Body)
		}
	}
	ids := append([]string{}, extra...)
	for _, d := range root.Dependencies {
		if d.Type != "embedded" && d.ProjectID != "" {
			ids = append(ids, d.ProjectID)
		}
	}
	type proj struct {
		ID    string `json:"id"`
		Slug  string `json:"slug"`
		Title string `json:"title"`
		Icon  string `json:"icon_url"`
		Type  string `json:"project_type"`
	}
	info := map[string]proj{}
	resolve := map[string]string{} // version_id -> проект, когда указана только версия
	for _, d := range root.Dependencies {
		if d.Type != "embedded" && d.ProjectID == "" && d.VersionID != "" {
			var v mrVersion
			if mr.get(ctx, s, "/version/"+url.PathEscape(d.VersionID), &v) == nil {
				resolve[d.VersionID] = v.ProjectID
				ids = append(ids, v.ProjectID)
			}
		}
	}
	if len(ids) > 0 {
		b, _ := json.Marshal(ids)
		var list []proj
		if err := mr.get(ctx, s, "/projects?ids="+url.QueryEscape(string(b)), &list); err != nil {
			return "", nil, err
		}
		for _, p := range list {
			info[p.ID] = p
			if p.Slug != "" {
				info[p.Slug] = p
			}
		}
	}
	deps := append([]mrDep{}, root.Dependencies...)
	needed := map[string]bool{}
	for _, slug := range extra {
		pid := slug
		if p, ok := info[slug]; ok {
			pid = p.ID
		}
		needed[pid] = true
		listed := false
		for _, d := range root.Dependencies {
			listed = listed || d.ProjectID == pid
		}
		if !listed {
			deps = append(deps, mrDep{ProjectID: pid, Type: "required"})
		}
	}
	nodes := []depNode{}
	for _, d := range deps {
		pid := d.ProjectID
		if pid == "" {
			pid = resolve[d.VersionID]
		}
		if d.Type == "embedded" || pid == "" {
			continue
		}
		p := info[pid]
		if needed[pid] && d.Type == "optional" {
			d.Type = "required"
		}
		n := depNode{ID: pid, Title: p.Title, Icon: p.Icon, Type: p.Type, Rel: d.Type, State: "missing"}
		if n.Title == "" {
			n.Title = pid
		}
		if _, ok := typeDirs[n.Type]; !ok || n.Type == "modpack" {
			n.Type = "mod"
		}
		var v mrVersion
		found := false
		if d.VersionID != "" && mr.get(ctx, s, "/version/"+url.PathEscape(d.VersionID), &v) == nil {
			if pinFits(v, e.MC, loadersFor(n.Type)) || d.Type == "incompatible" {
				found, n.Pinned = true, true
			}
		}
		noLoader := n.Type == "mod" && len(mrLoaders(e.Loader)) == 0 // ванильной игре моды не поставить
		if noLoader {
			found, n.Pinned = false, false
		}
		if !found && !noLoader && d.Type != "incompatible" {
			if vers, err := mrVersions(ctx, s, pid, e.MC, loadersFor(n.Type)); err == nil {
				v, found = mrBest(vers, loadersFor(n.Type))
			}
		}
		have := projectFiles(gdir, pid, p.Slug, n.Type)
		if found {
			n.Version, n.Ver = v.ID, v.VersionNum
		}
		switch {
		case len(have) > 0:
			n.State = "installed"
			if f, ok := v.file(); n.Pinned && ok && !fileOK(have[0], 0, f.Hashes.SHA1) {
				n.State = "other"
			}
		case noLoader && d.Type != "incompatible":
			n.State = "noloader"
		case !found && d.Type != "incompatible":
			n.State = "none"
		}
		switch {
		case p.Slug == "oculus" && n.State == "none":
			n.Note = a.tr("Oculus есть только до Forge 1.20.1 — на новых версиях берите NeoForge и Iris", "Oculus stops at Forge 1.20.1 — on newer versions use NeoForge with Iris")
		case typ == "resourcepack" && needed[pid]:
			n.Note = a.tr("нужен по описанию пака", "required per the pack description")
		}
		nodes = append(nodes, n)
	}
	order := map[string]int{"required": 0, "optional": 1, "incompatible": 2}
	sort.SliceStable(nodes, func(i, j int) bool { return order[nodes[i].Rel] < order[nodes[j].Rel] })
	return root.VersionNum, nodes, nil
}

// hCatDeps: ?type=&id=&build=&version= — зависимости одной версии проекта.
func (a *App) hCatDeps(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	typ := q.Get("type")
	if _, ok := typeDirs[typ]; !ok {
		typ = "mod"
	}
	s := a.settings()
	e := a.catEff(s, q.Get("build"))
	if q.Get("id") == "" || e.MC == "" {
		jerr(w, 400, a.tr("Сначала выберите версию игры", "Pick a game version first"))
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 40*time.Second)
	defer cancel()
	ver, nodes, err := a.depTree(ctx, s, e, q.Get("id"), typ, q.Get("version"))
	if err != nil {
		jerr(w, 502, err.Error())
		return
	}
	jw(w, map[string]any{"ver": ver, "mc": e.MC, "loader": e.Loader, "deps": nodes})
}
