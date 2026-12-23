package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// Corelix — загрузчик с оптимизациями для клиента (Kumolix/OptiCore). Подключается к чистой ванильной версии из списка.
// В релизе лежит один corelix-bundle.zip (+ .sha256) на все версии, список поддерживаемых версий — corelix-versions.txt.
const (
	corelixRepo          = "Kumolix/OptiCore"
	corelixMain          = "dev.corelix.loader.CorelixMain"
	corelixBundle        = "corelix-bundle.zip"
	corelixVersionsAsset = "corelix-versions.txt"
	corelixFabricoreJar  = "corelix-fabricore.jar"
)

// corelixDefaultMC — запасной вариант, пока список версий ни разу не удалось получить.
const corelixDefaultMC = "1.21.3"

// parseCorelixVersions разбирает corelix-versions.txt: по версии в строке, пустые строки и # игнорируются.
func parseCorelixVersions(txt string) []string {
	var out []string
	seen := map[string]bool{}
	for _, ln := range strings.Split(txt, "\n") {
		ln = strings.TrimSpace(strings.TrimPrefix(ln, "\ufeff"))
		if ln == "" || strings.HasPrefix(ln, "#") || seen[ln] {
			continue
		}
		seen[ln] = true
		out = append(out, ln)
	}
	return out
}

// corelixSupported: есть ли у Corelix поддержка этой версии игры (по списку из последнего релиза).
func (a *App) corelixSupported(mc string) bool {
	l := a.corelixVersions()
	if len(l) == 0 {
		return mc == corelixDefaultMC
	}
	for _, v := range l {
		if v == mc {
			return true
		}
	}
	return false
}

func (a *App) corelixVersions() []string {
	b, err := os.ReadFile(filepath.Join(a.corelixDir(), "versions.txt"))
	if err != nil {
		return nil
	}
	return parseCorelixVersions(string(b))
}

type corelix struct {
	dir, tag  string
	fabricore string // папка с corelix-fabricore.jar; пусто — FabriCore не подключён
}

func (c *corelix) loader() string { return filepath.Join(c.dir, "corelix-loader.jar") }
func (c *corelix) libs() string   { return filepath.Join(c.dir, "libs") }
func (c *corelix) mods() string   { return filepath.Join(c.dir, "mods") }

// modsArg — значение -Dcorelix.mods: папка бандла, при включённом FabriCore ещё и его папка (разделитель — как у путей ОС: ; на Windows, : на Linux).
func (c *corelix) modsArg() string {
	if c.fabricore == "" {
		return c.mods()
	}
	return c.mods() + string(os.PathListSeparator) + c.fabricore
}

func (a *App) corelixDir() string { return a.path("corelix") }

func (a *App) corelixCached() *corelix {
	b, err := os.ReadFile(filepath.Join(a.corelixDir(), "tag.txt"))
	if err != nil {
		return nil
	}
	tag := strings.TrimSpace(string(b))
	if tag == "" {
		return nil
	}
	c := &corelix{dir: filepath.Join(a.corelixDir(), "bundle-"+tag), tag: tag}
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

// corelixRelease читает последний релиз, обновляет список поддерживаемых версий и возвращает тег и карту имя→адрес.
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
	if u := m[corelixVersionsAsset]; u != "" {
		if txt, err := getText(ctx, u); err == nil && len(parseCorelixVersions(txt)) > 0 {
			_ = os.MkdirAll(a.corelixDir(), 0o755)
			_ = writeFileAtomic(filepath.Join(a.corelixDir(), "versions.txt"), []byte(txt), 0o644)
		}
	}
	return rel.Tag, m, nil
}

// downloadVerified скачивает файл и сверяет его с .sha256 из релиза.
func (a *App) downloadVerified(ctx context.Context, url, shaURL, dst string) error {
	if err := a.fetchFile(ctx, url, dst, "", 0, nil); err != nil {
		return err
	}
	want, err := getText(ctx, shaURL)
	if err != nil || !strings.HasPrefix(strings.ToLower(strings.TrimSpace(want)), fileSHA256(dst)) {
		_ = os.Remove(dst)
		return errors.New(a.tr("контрольная сумма не совпала", "checksum mismatch"))
	}
	return nil
}

// ensureCorelix берёт бандл из последнего релиза (один на все версии; кэш — по тегу); без сети или при сбое — ранее скачанный.
// nil: Corelix недоступен, игра запускается ванильной. fabricore: подключить FabriCore (Fabric-моды).
func (a *App) ensureCorelix(ctx context.Context, mc string, fabricore bool) *corelix {
	cached := a.corelixCached()
	tag, assets, err := a.corelixRelease(ctx)
	if err != nil {
		if cached == nil {
			a.lg.add("[Mobilix] " + a.tr("Corelix: не удалось получить релиз, запускаю ванильную игру.", "Corelix: could not get a release, launching vanilla."))
		}
		return a.withFabricore(ctx, cached, nil, "", fabricore)
	}
	if !a.corelixSupported(mc) { // список версий только что обновился
		a.lg.add("[Mobilix] " + a.tr("Corelix: Minecraft "+mc+" не поддерживается, запускаю ванильную игру.", "Corelix: Minecraft "+mc+" is not supported, launching vanilla."))
		return nil
	}
	if cached == nil || cached.tag != tag {
		if assets[corelixBundle] == "" || assets[corelixBundle+".sha256"] == "" {
			a.lg.add("[Mobilix] " + a.tr("Corelix: в релизе нет бандла, ", "Corelix: the release has no bundle, ") + a.tr("использую прежний.", "using the previous one."))
		} else if c := a.installBundle(ctx, tag, assets); c != nil {
			cached = c
		}
	}
	return a.withFabricore(ctx, cached, assets, tag, fabricore)
}

func (a *App) installBundle(ctx context.Context, tag string, assets map[string]string) *corelix {
	a.lg.add("[Mobilix] " + a.tr("Corelix: скачиваю релиз ", "Corelix: downloading release ") + tag)
	tmpZip := filepath.Join(a.path("cache"), corelixBundle)
	if err := a.downloadVerified(ctx, assets[corelixBundle], assets[corelixBundle+".sha256"], tmpZip); err != nil {
		a.lg.add("[Mobilix] Corelix: " + err.Error())
		return nil
	}
	dir := filepath.Join(a.corelixDir(), "bundle-"+tag)
	_ = os.RemoveAll(dir)
	if err := unzip(tmpZip, dir, nil); err != nil {
		_ = os.RemoveAll(dir)
		a.lg.add("[Mobilix] Corelix: " + err.Error())
		return nil
	}
	_ = os.Remove(tmpZip)
	c := &corelix{dir: dir, tag: tag}
	if _, err := os.Stat(c.loader()); err != nil {
		_ = os.RemoveAll(dir)
		return nil
	}
	_ = os.WriteFile(filepath.Join(dir, "READY"), []byte("ok"), 0o644)
	_ = writeFileAtomic(filepath.Join(a.corelixDir(), "tag.txt"), []byte(tag), 0o644)
	a.cleanCorelix("bundle-", "bundle-"+tag)
	// остатки прежней схемы (бандл на каждую версию)
	if m, _ := filepath.Glob(filepath.Join(a.corelixDir(), "tag-*.txt")); len(m) > 0 {
		for _, f := range m {
			_ = os.Remove(f)
		}
	}
	a.lg.add("[Mobilix] Corelix " + tag + " " + a.tr("установлен", "installed"))
	return c
}

// cleanCorelix удаляет папки с префиксом, кроме keep.
func (a *App) cleanCorelix(prefix, keep string) {
	ents, err := os.ReadDir(a.corelixDir())
	if err != nil {
		return
	}
	for _, e := range ents {
		if e.IsDir() && strings.HasPrefix(e.Name(), prefix) && e.Name() != keep {
			_ = os.RemoveAll(filepath.Join(a.corelixDir(), e.Name()))
		}
	}
}

// withFabricore при включённой настройке докачивает corelix-fabricore.jar в отдельную папку fabricore-<tag>.
func (a *App) withFabricore(ctx context.Context, c *corelix, assets map[string]string, tag string, want bool) *corelix {
	if c == nil || !want {
		return c
	}
	cp := *c
	dir := filepath.Join(a.corelixDir(), "fabricore-"+c.tag)
	jar := filepath.Join(dir, corelixFabricoreJar)
	if _, err := os.Stat(jar); err == nil {
		cp.fabricore = dir
		return &cp
	}
	if assets == nil || assets[corelixFabricoreJar] == "" || assets[corelixFabricoreJar+".sha256"] == "" {
		a.lg.add("[Mobilix] " + a.tr("FabriCore: файла нет в релизе, запускаю без него.", "FabriCore: not in the release, launching without it."))
		return c
	}
	_ = os.MkdirAll(dir, 0o755)
	if err := a.downloadVerified(ctx, assets[corelixFabricoreJar], assets[corelixFabricoreJar+".sha256"], jar); err != nil {
		_ = os.RemoveAll(dir)
		a.lg.add("[Mobilix] FabriCore: " + err.Error())
		return c
	}
	a.cleanCorelix("fabricore-", "fabricore-"+c.tag)
	a.lg.add("[Mobilix] FabriCore " + a.tr("установлен", "installed"))
	cp.fabricore = dir
	return &cp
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
	c := a.ensureCorelix(ctx, e.MC, s.Fabricore)
	if c == nil {
		return nil, ""
	}
	return c, mp
}
