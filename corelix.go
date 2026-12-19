package main

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// Corelix — загрузчик с оптимизациями для клиента (Kumolix/OptiCore). Подключается к чистой ванильной версии из списка.
const (
	corelixRepo   = "Kumolix/OptiCore"
	corelixMain   = "dev.corelix.loader.CorelixMain"
	corelixBundle = "corelix-bundle.zip"
)

const corelixDefaultMC = "1.21.3"

// corelixBundleNames: имена архивов для версии. С v0.7.2 — по версии (corelix-bundle-<mc>.zip), для 1.21.3 ещё и прежнее имя.
func corelixBundleNames(mc string) []string {
	n := []string{"corelix-bundle-" + mc + ".zip"}
	if mc == corelixDefaultMC {
		n = append(n, corelixBundle)
	}
	return n
}

// corelixSupported: версии, для которых в последнем релизе есть бандл (список обновляется при открытии «Версий» и при запуске).
func (a *App) corelixSupported(mc string) bool {
	if mc == corelixDefaultMC {
		return true
	}
	for _, v := range a.corelixVersions() {
		if v == mc {
			return true
		}
	}
	return false
}

func (a *App) corelixVersions() []string {
	var l []string
	if b, err := os.ReadFile(filepath.Join(a.corelixDir(), "versions.json")); err == nil {
		_ = json.Unmarshal(b, &l)
	}
	return l
}

type corelix struct {
	dir, tag string
}

func (c *corelix) loader() string { return filepath.Join(c.dir, "corelix-loader.jar") }
func (c *corelix) libs() string   { return filepath.Join(c.dir, "libs") }
func (c *corelix) mods() string   { return filepath.Join(c.dir, "mods") }

func (a *App) corelixDir() string { return a.path("corelix") }

func (a *App) corelixCached(mc string) *corelix {
	b, err := os.ReadFile(filepath.Join(a.corelixDir(), "tag-"+mc+".txt"))
	if err != nil {
		return nil
	}
	tag := strings.TrimSpace(string(b))
	c := &corelix{filepath.Join(a.corelixDir(), "bundle-"+tag+"-"+mc), tag}
	if _, err := os.Stat(filepath.Join(c.dir, "READY")); err != nil {
		return nil
	}
	if _, err := os.Stat(c.loader()); err != nil {
		return nil
	}
	return c
}

type corelixRel struct {
	Tag    string `json:"tag_name"`
	Draft  bool   `json:"draft"`
	Assets []struct {
		Name string `json:"name"`
		URL  string `json:"browser_download_url"`
	} `json:"assets"`
}

// corelixRelease читает последний релиз, обновляет список версий с бандлами и возвращает карту имя→адрес.
func (a *App) corelixRelease(ctx context.Context) (string, map[string]string, error) {
	var rel corelixRel
	if err := getJSON(ctx, "https://api.github.com/repos/"+corelixRepo+"/releases/latest", &rel); err != nil || rel.Tag == "" || rel.Draft {
		if err == nil {
			err = errors.New("no release")
		}
		return "", nil, err
	}
	m := map[string]string{}
	for _, x := range rel.Assets {
		m[x.Name] = x.URL
	}
	var vs []string
	for n := range m {
		if strings.HasPrefix(n, "corelix-bundle-") && strings.HasSuffix(n, ".zip") && m[n+".sha256"] != "" {
			vs = append(vs, strings.TrimSuffix(strings.TrimPrefix(n, "corelix-bundle-"), ".zip"))
		}
	}
	sort.Strings(vs)
	if len(vs) > 0 {
		b, _ := json.Marshal(vs)
		_ = os.MkdirAll(a.corelixDir(), 0o755)
		_ = os.WriteFile(filepath.Join(a.corelixDir(), "versions.json"), b, 0o644)
	}
	return rel.Tag, m, nil
}

// ensureCorelix берёт бандл под версию игры из последнего релиза; без сети или при сбое — ранее скачанный. nil: Corelix недоступен.
func (a *App) ensureCorelix(ctx context.Context, mc string) *corelix {
	cached := a.corelixCached(mc)
	tag, assets, err := a.corelixRelease(ctx)
	if err != nil {
		if cached == nil {
			a.lg.add("[Mobilix] " + a.tr("Corelix: не удалось получить релиз, запускаю ванильную игру.", "Corelix: could not get a release, launching vanilla."))
		}
		return cached
	}
	if cached != nil && cached.tag == tag {
		return cached
	}
	var zipURL, shaURL string
	for _, n := range corelixBundleNames(mc) {
		if assets[n] != "" && assets[n+".sha256"] != "" {
			zipURL, shaURL = assets[n], assets[n+".sha256"]
			break
		}
	}
	if zipURL == "" {
		if cached == nil {
			a.lg.add("[Mobilix] " + a.tr("Corelix: для Minecraft "+mc+" бандла нет, запускаю ванильную игру.", "Corelix: no bundle for Minecraft "+mc+", launching vanilla."))
		}
		return cached
	}
	a.lg.add("[Mobilix] " + a.tr("Corelix: скачиваю релиз ", "Corelix: downloading release ") + tag + " (" + mc + ")")
	tmpZip := filepath.Join(a.path("cache"), "corelix-bundle-"+mc+".zip")
	if err := a.fetchFile(ctx, zipURL, tmpZip, "", 0, nil); err != nil {
		a.lg.add("[Mobilix] Corelix: " + err.Error())
		return cached
	}
	want, err := getText(ctx, shaURL)
	if err != nil || !strings.HasPrefix(strings.ToLower(strings.TrimSpace(want)), fileSHA256(tmpZip)) {
		a.lg.add("[Mobilix] Corelix: " + a.tr("контрольная сумма не совпала, использую прежнюю версию", "checksum mismatch, keeping the previous version"))
		_ = os.Remove(tmpZip)
		return cached
	}
	dir := filepath.Join(a.corelixDir(), "bundle-"+tag+"-"+mc)
	_ = os.RemoveAll(dir)
	if err := unzip(tmpZip, dir, nil); err != nil {
		_ = os.RemoveAll(dir)
		a.lg.add("[Mobilix] Corelix: " + err.Error())
		return cached
	}
	_ = os.Remove(tmpZip)
	c := &corelix{dir, tag}
	if _, err := os.Stat(c.loader()); err != nil {
		_ = os.RemoveAll(dir)
		return cached
	}
	_ = os.WriteFile(filepath.Join(dir, "READY"), []byte("ok"), 0o644)
	_ = os.WriteFile(filepath.Join(a.corelixDir(), "tag-"+mc+".txt"), []byte(tag), 0o644)
	// старые бандлы этой же версии игры больше не нужны
	if ents, err := os.ReadDir(a.corelixDir()); err == nil {
		for _, e := range ents {
			if e.IsDir() && strings.HasSuffix(e.Name(), "-"+mc) && filepath.Join(a.corelixDir(), e.Name()) != dir {
				_ = os.RemoveAll(filepath.Join(a.corelixDir(), e.Name()))
			}
		}
	}
	a.lg.add("[Mobilix] Corelix " + tag + " " + a.tr("установлен", "installed"))
	return c
}

func fileSHA256(p string) string {
	f, err := os.Open(p)
	if err != nil {
		return ""
	}
	defer f.Close()
	h := sha256.New()
	_, _ = io.Copy(h, f)
	return hex.EncodeToString(h.Sum(nil))
}

// corelixPlan: нужен ли Corelix для этого запуска и откуда взять маппинги клиента.
func (a *App) corelixPlan(ctx context.Context, v *Version, s Settings, e Eff) (*corelix, string) {
	if !s.Corelix || (e.Loader != "" && e.Loader != "vanilla") || !a.corelixSupported(e.MC) || v.ID != e.MC {
		return nil, ""
	}
	m, ok := v.Downloads["client_mappings"]
	if !ok || m.URL == "" {
		a.lg.add("[Mobilix] " + a.tr("Corelix: у версии нет маппингов, пропускаю.", "Corelix: no mappings for this version, skipping."))
		return nil, ""
	}
	mp := a.path("shared", "versions", e.MC, "client_mappings.txt")
	if err := a.fetchFile(ctx, m.URL, mp, m.SHA1, 0, nil); err != nil {
		a.lg.add("[Mobilix] " + a.tr("Corelix: не скачались маппинги, запускаю ванильную игру.", "Corelix: mappings failed, launching vanilla."))
		return nil, ""
	}
	c := a.ensureCorelix(ctx, e.MC)
	if c == nil {
		return nil, ""
	}
	return c, mp
}

var _ = zip.ErrFormat
var _ = json.Marshal
var _ = errors.New
