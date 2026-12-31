package main

import (
	"context"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// ---------- HTTP ----------

func jw(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(v)
}

func jerr(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": msg})
}

func (a *App) api(mux *http.ServeMux, p string, h http.HandlerFunc) {
	mux.HandleFunc(p, func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if !strings.HasPrefix(host, "127.0.0.1:") && !strings.HasPrefix(host, "localhost:") {
			http.Error(w, "forbidden", 403)
			return
		}
		if r.Header.Get("X-K") != a.token && !(r.Method == "GET" && r.URL.Query().Get("k") == a.token) { // k в адресе — для <img>
			http.Error(w, "forbidden", 403)
			return
		}
		h(w, r)
	})
}

func readBody(r *http.Request, v any) error {
	return json.NewDecoder(io.LimitReader(r.Body, 8<<20)).Decode(v)
}

func (a *App) routes() http.Handler {
	mux := http.NewServeMux()
	sub, _ := fs.Sub(uiFS, "ui")
	fsrv := http.FileServer(http.FS(sub))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		// Windows иногда отдаёт .js как text/plain из реестра, и модули не загружаются; типы задаём сами
		switch strings.ToLower(filepath.Ext(r.URL.Path)) {
		case ".js", ".mjs":
			w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		case ".css":
			w.Header().Set("Content-Type", "text/css; charset=utf-8")
		case ".svg":
			w.Header().Set("Content-Type", "image/svg+xml")
		}
		fsrv.ServeHTTP(w, r)
	})

	a.api(mux, "/api/ping", func(w http.ResponseWriter, r *http.Request) {
		a.mu.Lock()
		a.lastPing = time.Now()
		a.pinged = true
		a.mu.Unlock()
		jw(w, map[string]any{"ok": true})
	})
	a.api(mux, "/api/state", func(w http.ResponseWriter, r *http.Request) {
		jw(w, map[string]any{
			"version": appVersion, "settings": a.settings(), "installed": a.installedVersions(),
			"ramMb": totalRAMMB(), "dataDir": a.dataDir, "update": a.updateTag, "account": a.accountPublic(), "cf": cfKey != "", "os": runtime.GOOS,
			"status": a.status(), "rev": a.revNow(),
		})
	})
	a.api(mux, "/api/settings", func(w http.ResponseWriter, r *http.Request) {
		var patch map[string]any
		if readBody(r, &patch) != nil {
			jerr(w, 400, "bad json")
			return
		}
		a.saveSettings(func(s *Settings) {
			b, _ := json.Marshal(s)
			var cur map[string]any
			_ = json.Unmarshal(b, &cur)
			for k, v := range patch {
				cur[k] = v
			}
			b, _ = json.Marshal(cur)
			_ = json.Unmarshal(b, s)
			s.Nick = cleanNick(s.Nick)
		})
		jw(w, map[string]any{"settings": a.settings(), "rev": a.revNow()})
	})
	a.api(mux, "/api/events", a.hEvents)
	a.api(mux, "/api/status", func(w http.ResponseWriter, r *http.Request) {
		st := a.status()
		a.mu.Lock()
		st["update"] = a.updateTag
		a.mu.Unlock()
		jw(w, st)
	})
	a.api(mux, "/api/versions", a.hVersions)
	a.api(mux, "/api/loaders", a.hLoaders)
	a.api(mux, "/api/installed", func(w http.ResponseWriter, r *http.Request) { jw(w, map[string]any{"list": a.installedList()}) })
	a.api(mux, "/api/build/create", a.hBuildCreate)
	a.api(mux, "/api/build/delete", a.hBuildDelete)
	a.api(mux, "/api/build/dup", a.hBuildDup)
	a.api(mux, "/api/build/icon", a.hBuildIcon)
	a.api(mux, "/api/catalog/active", a.hCatActive)
	a.ztRoutes(mux)
	a.api(mux, "/api/install2", func(w http.ResponseWriter, r *http.Request) {
		var b struct{ MC, Loader, LoaderVer string }
		if readBody(r, &b) != nil || b.MC == "" {
			jerr(w, 400, "bad request")
			return
		}
		if b.Loader == "" {
			b.Loader = "vanilla"
		}
		e := Eff{b.MC, b.Loader, b.LoaderVer, ""}
		a.enqueue(verKeyOf(b.MC, b.Loader), "install", func(ctx context.Context) error { return a.runJobE(ctx, "install", a.settings(), e) })
		jw(w, map[string]any{"queued": true})
	})
	a.api(mux, "/api/version/delete", a.hVersionDelete)
	a.api(mux, "/api/build/fromcurrent", a.hBuildFromCurrent)
	a.api(mux, "/api/catalog/files", a.hCatFiles)
	a.api(mux, "/api/catalog/deps", a.hCatDeps)
	a.api(mux, "/api/build/export", a.hBuildExport)
	a.api(mux, "/api/import", a.hImport)
	a.api(mux, "/api/worlds", a.hWorlds)
	a.api(mux, "/api/backups", a.hBackups)
	a.api(mux, "/api/backups/restore", a.hRestore)
	a.api(mux, "/api/account", func(w http.ResponseWriter, r *http.Request) { jw(w, a.accountPublic()) })
	a.api(mux, "/api/account/ely", func(w http.ResponseWriter, r *http.Request) {
		var b struct{ User, Pass, Code string }
		if readBody(r, &b) != nil || b.User == "" || b.Pass == "" {
			jerr(w, 400, a.tr("Введите логин и пароль", "Enter login and password"))
			return
		}
		pass := b.Pass
		if b.Code != "" {
			pass += ":" + b.Code
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		if err := a.elyLogin(ctx, b.User, pass); err != nil {
			jerr(w, 401, err.Error())
			return
		}
		jw(w, a.accountPublic())
	})
	a.api(mux, "/api/account/mode", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Mode string `json:"mode"`
		}
		_ = readBody(r, &b)
		ac := a.accountRaw()
		if b.Mode == "ely" && ac.Type == "ely" {
			ac.Off = false
			a.saveAccount(ac)
			a.saveSettings(func(s *Settings) { s.SkinSrc = "ely"; s.SkinNick = "" })
		} else if b.Mode == "offline" {
			if ac.Type == "ely" {
				ac.Off = true
				a.saveAccount(ac)
			}
			a.saveSettings(func(s *Settings) { s.SkinSrc = "mojang" })
		}
		jw(w, a.accountPublic())
	})
	a.api(mux, "/api/account/logout", func(w http.ResponseWriter, r *http.Request) {
		a.saveAccount(Account{})
		a.saveSettings(func(s *Settings) { s.SkinSrc = "mojang" })
		jw(w, map[string]any{"ok": true})
	})
	a.api(mux, "/api/update/apply", func(w http.ResponseWriter, r *http.Request) {
		if err := a.startFn("update", a.applyUpdate); err != nil {
			jerr(w, 409, err.Error())
			return
		}
		jw(w, map[string]any{"ok": true})
	})
	a.api(mux, "/api/play", func(w http.ResponseWriter, r *http.Request) {
		if err := a.startJob("play"); err != nil {
			jerr(w, 409, err.Error())
			return
		}
		jw(w, map[string]any{"ok": true})
	})
	a.api(mux, "/api/install", func(w http.ResponseWriter, r *http.Request) {
		if err := a.startJob("install"); err != nil {
			jerr(w, 409, err.Error())
			return
		}
		jw(w, map[string]any{"ok": true})
	})
	a.api(mux, "/api/cancel", func(w http.ResponseWriter, r *http.Request) {
		a.jmu.Lock()
		a.queue = nil // отмена снимает и очередь
		if a.cancel != nil {
			a.cancel()
		}
		a.jmu.Unlock()
		jw(w, map[string]any{"ok": true})
	})
	a.api(mux, "/api/stop", func(w http.ResponseWriter, r *http.Request) {
		a.gmu.Lock()
		if a.gameCmd != nil && a.gameCmd.Process != nil {
			killTree(a.gameCmd.Process.Pid)
		}
		a.gmu.Unlock()
		jw(w, map[string]any{"ok": true})
	})
	a.api(mux, "/api/log", func(w http.ResponseWriter, r *http.Request) {
		from, _ := strconv.Atoi(r.URL.Query().Get("from"))
		lines, next := a.lg.since(from)
		jw(w, map[string]any{"lines": lines, "next": next})
	})
	a.api(mux, "/api/log/file", func(w http.ResponseWriter, r *http.Request) {
		name := "latest.log"
		if r.URL.Query().Get("prev") == "1" {
			name = "previous.log"
		}
		b, _ := os.ReadFile(a.path("logs", name))
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write(b)
	})
	a.api(mux, "/api/skin", a.hSkin)
	a.api(mux, "/api/skin/import", func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if len(b) < 8 || string(b[1:4]) != "PNG" {
			jerr(w, 400, a.tr("Нужен PNG-файл скина", "A PNG skin file is required"))
			return
		}
		_ = os.MkdirAll(a.path("skins"), 0o755)
		_ = os.WriteFile(a.path("skins", "custom.png"), b, 0o644)
		a.saveSettings(func(s *Settings) { s.SkinSrc = "file" })
		jw(w, map[string]any{"ok": true})
	})
	a.api(mux, "/api/catalog/search", a.hCatSearch)
	a.api(mux, "/api/catalog/cfcats", a.hCfCats)
	a.api(mux, "/api/catalog/install", a.hCatInstall)
	a.api(mux, "/api/catalog/installed", a.hCatInstalled)
	a.api(mux, "/api/catalog/remove", a.hCatRemove)
	a.api(mux, "/api/wipe", func(w http.ResponseWriter, r *http.Request) {
		a.jmu.Lock()
		b := a.busy
		a.jmu.Unlock()
		a.gmu.Lock()
		running := a.gameCmd != nil
		a.gmu.Unlock()
		if b || running {
			jerr(w, 409, a.tr("Сначала дождитесь конца загрузки или закройте игру", "Wait for the download to finish or close the game first"))
			return
		}
		for _, d := range []string{"shared/versions", "shared/libraries", "shared/assets", "runtimes", "cache"} {
			_ = os.RemoveAll(a.path(filepath.FromSlash(d)))
		}
		a.lg.add("[Mobilix] " + a.tr("Скачанные файлы удалены (миры и моды сохранены)", "Downloads deleted (worlds and mods kept)"))
		jw(w, map[string]any{"ok": true})
	})
	a.api(mux, "/api/openfolder", func(w http.ResponseWriter, r *http.Request) {
		which := r.URL.Query().Get("which")
		dir := a.path()
		if which == "game" {
			dir = a.gameDir(a.settings())
		}
		_ = os.MkdirAll(dir, 0o755)
		openPath(dir)
		jw(w, map[string]any{"ok": true})
	})
	a.api(mux, "/api/openurl", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			URL string `json:"url"`
		}
		_ = readBody(r, &b)
		u, err := url.Parse(b.URL)
		ok := map[string]bool{"t.me": true, "github.com": true, "modrinth.com": true, "www.tiktok.com": true, "kumolix.github.io": true, "ely.by": true, "www.zerotier.com": true, "my.zerotier.com": true, "account.ely.by": true}
		if err != nil || u.Scheme != "https" || !ok[u.Host] {
			jerr(w, 400, "url not allowed")
			return
		}
		openURL(b.URL)
		jw(w, map[string]any{"ok": true})
	})
	a.api(mux, "/api/stats", func(w http.ResponseWriter, r *http.Request) {
		st := a.statsLoad()
		st.mu.Lock()
		d := st.d
		d.Sessions = append([]statSess{}, st.d.Sessions...)
		st.mu.Unlock()
		jw(w, statsAggregate(d, time.Now()))
	})
	a.api(mux, "/api/discover", a.hDiscover)
	a.api(mux, "/api/corelix/versions", func(w http.ResponseWriter, r *http.Request) {
		go func() {
			ctx, c := context.WithTimeout(context.Background(), 20*time.Second)
			defer c()
			_, _, _ = a.corelixRelease(ctx)
		}()
		vs := a.corelixVersions()
		if len(vs) == 0 {
			vs = []string{corelixDefaultMC}
		}
		jw(w, map[string]any{"versions": vs})
	})
	a.api(mux, "/api/img", a.hImg)
	a.api(mux, "/api/save/png", a.hSavePNG)
	a.api(mux, "/api/exit", func(w http.ResponseWriter, r *http.Request) {
		jw(w, map[string]any{"ok": true})
		go func() { time.Sleep(250 * time.Millisecond); a.shutdown() }()
	})
	return mux
}

func (a *App) shutdown() {
	if a.browser != nil && a.browser.Process != nil {
		killTree(a.browser.Process.Pid)
	}
	os.Exit(0)
}
