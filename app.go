package main

import (
	"context"
	"embed"
	"os/exec"
	"path/filepath"
	"strconv"
	"sync"
	"time"
)

//go:embed ui
var uiFS embed.FS

const appVersion = "1.2.1"
const fixedPort = 52871

func itoa(n int) string { return strconv.Itoa(n) }

// ---------- настройки ----------

type Build struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	MC        string `json:"mc"`
	Loader    string `json:"loader"`
	LoaderVer string `json:"loaderVer"`
}

type CTheme struct {
	Name   string            `json:"name"`
	Colors map[string]string `json:"colors"`
}

type Settings struct {
	Lang        string   `json:"lang"` // ru | en
	UIScale     int      `json:"uiScale"`
	Look        string   `json:"look"`     // "" классика | min | glass
	Style       string   `json:"style"`    // new (графит) | old (классика, зелёный)
	Light       bool     `json:"light"`    // светлая тема
	MenuType    string   `json:"menuType"` // side (по наведению) | bottom
	Aurora      bool     `json:"aurora"`
	Nick        string   `json:"nick"`
	SkinSrc     string   `json:"skinSrc"`   // mojang | ely | file
	SkinNick    string   `json:"skinNick"`  // ник, по которому берётся скин (пусто — ник игрока)
	SkinModel   int      `json:"skinModel"` // 0 авто, 1 широкий, 2 стройный
	RamMB       int      `json:"ramMb"`
	MemAuto     bool     `json:"memAuto"`
	JavaPath    string   `json:"javaPath"`
	JvmArgs     string   `json:"jvmArgs"`
	GC          string   `json:"gc"` // "" | G1 | Parallel | Serial | ZGC
	Fullscreen  bool     `json:"fullscreen"`
	Threads     int      `json:"threads"`
	Isolate     bool     `json:"isolate"`
	CloseOnPlay bool     `json:"closeOnPlay"`
	Selected    string   `json:"selected"`
	Loader      string   `json:"loader"` // vanilla | fabric | quilt | forge | neoforge
	LoaderVer   string   `json:"loaderVer"`
	Build       string   `json:"build"` // id выбранной сборки ("" — обычная версия)
	Builds      []Build  `json:"builds"`
	UpdMode     int      `json:"updMode"` // 0 не проверять, 1 сообщать, 2 скачивать
	ModAuto     bool     `json:"modAuto"`
	ModDlManual bool     `json:"modDlManual"`
	WorldBackup bool     `json:"worldBackup"`
	Mirrors     bool     `json:"mirrors"` // зеркала BMCLAPI как запасной путь загрузки
	MirrorAPI   string   `json:"mirrorApi"`
	ModSource   string   `json:"modSource"` // modrinth | curseforge
	Corelix     bool     `json:"corelix"`
	Fabricore   bool     `json:"fabricore"` // подключать FabriCore: Fabric-моды поверх Corelix
	Preset      int      `json:"preset"`    // 0 не менять, 1..4 быстрые настройки графики
	PresetStamp int      `json:"presetStamp"`
	MaxFps      int      `json:"maxFps"` // 0 не менять
	Mip         int      `json:"mip"`    // -1 не менять
	CThemes     []CTheme `json:"cThemes"`
	CSel        int      `json:"cSel"` // -1 встроенная тема
	ZtNets      []ZtNet  `json:"ztNets"`
	ZtButton    bool     `json:"ztButton"` // кнопка ZeroTier на главном экране
	ZtOn        bool     `json:"ztOn"`
	ZtApi       string   `json:"ztApi"`    // токен ZeroTier Central (my.zerotier.com → Account → API Access Tokens)
	JoinIP      string   `json:"joinIP"`   // последний адрес «Подключиться по IP»
	JoinNext    bool     `json:"joinNext"` // следующий запуск сразу заходит на сервер JoinIP
	FxOn        bool     `json:"fxOn"`     // праздничные эффекты
}

const defaultMirrorAPI = "https://api.modrinth.black/v2"

func defaultSettings() Settings {
	return Settings{Lang: "ru", Style: "new", MenuType: "bottom", Aurora: true, Nick: "Player", SkinSrc: "mojang",
		RamMB: 4096, MemAuto: true, Threads: 8, Isolate: true, Loader: "vanilla", UpdMode: 1, ModAuto: true,
		WorldBackup: true, Mirrors: true, MirrorAPI: defaultMirrorAPI, ModSource: "modrinth", Corelix: true,
		Mip: -1, CSel: -1, Builds: []Build{}, CThemes: []CTheme{}, ZtNets: []ZtNet{}, FxOn: true}
}

type App struct {
	stMu    sync.Mutex
	stats   *statsStore
	dataDir string
	token   string
	port    int

	mu  sync.Mutex
	set Settings
	rev int // растёт при каждом изменении настроек и аккаунта; интерфейс по нему узнаёт, что пора обновиться

	jmu    sync.Mutex
	busy   bool
	kind   string
	stage  string
	done   int
	total  int
	errMsg string
	cancel context.CancelFunc
	queue  []qjob
	curKey string

	gmu     sync.Mutex
	gameCmd *exec.Cmd

	lg *Logger

	lastPing  time.Time
	pinged    bool
	browser   *exec.Cmd
	updateTag string
}

func (a *App) settings() Settings { a.mu.Lock(); defer a.mu.Unlock(); return a.set }

func (a *App) saveSettings(mut func(*Settings)) {
	a.mu.Lock()
	mut(&a.set)
	cp := a.set
	a.rev++
	a.mu.Unlock()
	_ = writeJSON(filepath.Join(a.dataDir, "settings.json"), cp, true, 0o644)
}

func (a *App) loadSettings() {
	a.set = defaultSettings()
	readJSON(filepath.Join(a.dataDir, "settings.json"), &a.set)
	if a.set.Lang == "" {
		a.set.Lang = "ru"
	}
	if a.set.Threads < 1 {
		a.set.Threads = 8
	}
	if a.set.RamMB < 512 {
		a.set.RamMB = 2048
	}
}

func (a *App) tr(ru, en string) string {
	if a.settings().Lang == "en" {
		return en
	}
	return ru
}

func (a *App) path(parts ...string) string {
	return filepath.Join(append([]string{a.dataDir}, parts...)...)
}

func (a *App) revNow() int { a.mu.Lock(); defer a.mu.Unlock(); return a.rev }
