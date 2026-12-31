package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

func init() { runtime.LockOSThread() }

func main() {
	dir := os.Getenv("MOBILIX_DATA")
	if dir == "" {
		base, err := os.UserConfigDir()
		if err != nil {
			base = "."
		}
		dir = filepath.Join(base, "Mobilix")
	}
	_ = os.MkdirAll(dir, 0o755)
	a := &App{dataDir: dir, lg: newLogger()}
	a.loadSettings()

	// второй запуск: поднять окно уже работающего лаунчера и выйти
	if b, err := os.ReadFile(a.path("run.json")); err == nil {
		var ri runInfo
		if json.Unmarshal(b, &ri) == nil && ri.Port > 0 {
			if c, err := net.DialTimeout("tcp", "127.0.0.1:"+itoa(ri.Port), 600*time.Millisecond); err == nil {
				_ = c.Close()
				if !focusWindow() {
					a.token = ri.Token
					a.openWindow("127.0.0.1:" + itoa(ri.Port))
				}
				return
			}
		}
	}
	tk := make([]byte, 16)
	_, _ = rand.Read(tk)
	a.token = hex.EncodeToString(tk)
	ln, err := net.Listen("tcp", "127.0.0.1:"+itoa(fixedPort))
	if err != nil {
		ln, err = net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}
	a.port = ln.Addr().(*net.TCPAddr).Port
	rb, _ := json.Marshal(runInfo{a.port, a.token})
	_ = os.WriteFile(a.path("run.json"), rb, 0o644)
	a.lg.add("[Mobilix] PC " + appVersion)
	cleanOld()
	go func() {
		for {
			if a.checkUpdate() {
				return
			}
			time.Sleep(30 * time.Minute)
		}
	}()
	mr.dir = a.path("cache", "mr2") // новый формат; старый кэш мог содержать ответы тестового сервера
	_ = os.RemoveAll(a.path("cache", "mr"))
	_ = os.RemoveAll(a.path("cache", "cat"))
	go a.warmCatalog()
	go a.discoverRefresh(false) // подборка для главного экрана готовится заранее
	srv := &http.Server{Handler: a.routes()}
	go func() { _ = srv.Serve(ln) }()
	addr := fmt.Sprintf("127.0.0.1:%d", a.port)
	if os.Getenv("MOBILIX_NOWINDOW") != "" {
		fmt.Printf("http://%s/?k=%s\n", addr, a.token)
		select {}
	}
	// собственное окно (WebView2 внутри exe); если не вышло, окно браузера в режиме приложения
	if a.runNative(fmt.Sprintf("http://%s/?k=%s", addr, a.token)) {
		a.shutdown()
	}
	a.openWindow(addr)
	a.watchdog()
}

func cleanNick(n string) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(n) {
		if r == '_' || (r >= '0' && r <= '9') || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') {
			b.WriteRune(r)
		}
	}
	s := b.String()
	if len(s) > 16 {
		s = s[:16]
	}
	if len(s) < 3 {
		return "Player"
	}
	return s
}
