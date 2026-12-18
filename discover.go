package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math/rand"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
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

func (a *App) discoverFetch(ctx context.Context, s Settings, loader string) ([]discItem, error) {
	var all [][]discItem
	for _, typ := range []string{"mod", "resourcepack", "shader"} {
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
		off := 40 + rand.Intn(600)
		p := fmt.Sprintf("/search?query=&facets=%s&limit=50&offset=%d&index=downloads", url.QueryEscape(string(fb)), off)
		if err := mrGet(ctx, s, p, &res); err != nil {
			return nil, err
		}
		var list []discItem
	hits:
		for _, d := range res.Hits {
			if d.IconURL == "" {
				continue
			}
			for _, c := range d.Categories {
				if c == "optimization" || c == "library" {
					continue hits
				}
			}
			list = append(list, discItem{typ, d.ProjectID, d.Title, d.Author, d.IconURL, d.Downloads, d.Description})
		}
		rand.Shuffle(len(list), func(i, j int) { list[i], list[j] = list[j], list[i] })
		if len(list) > 8 {
			list = list[:8]
		}
		all = append(all, list)
	}
	// перемешиваем типы по кругу: мод, ресурспак, шейдер, мод…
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
	return out, nil
}

func (a *App) hDiscover(w http.ResponseWriter, r *http.Request) {
	s := a.settings()
	loader := s.eff().Loader
	if loader == "vanilla" {
		loader = ""
	}
	file := a.path("cache", "discover.json")
	var c discCache
	if b, err := os.ReadFile(file); err == nil {
		_ = json.Unmarshal(b, &c)
	}
	fresh := c.At > 0 && time.Since(time.Unix(c.At, 0)) < 24*time.Hour && c.Loader == loader && len(c.Items) > 0
	if r.URL.Query().Get("fresh") == "1" && time.Since(time.Unix(c.At, 0)) > 10*time.Minute {
		fresh = false
	}
	if !fresh {
		ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
		defer cancel()
		items, err := a.discoverFetch(ctx, s, loader)
		if err == nil && len(items) > 0 {
			c = discCache{At: time.Now().Unix(), Loader: loader, Items: items}
			_ = os.MkdirAll(filepath.Dir(file), 0o755)
			b, _ := json.Marshal(c)
			_ = os.WriteFile(file, b, 0o644)
		}
		// при ошибке сети остаётся прошлый кэш (если он есть)
	}
	jw(w, map[string]any{"items": c.Items})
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
