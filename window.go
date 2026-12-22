package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

// ---------- окно ----------

func findBrowser() string {
	if p := os.Getenv("MOBILIX_BROWSER"); p != "" {
		return p
	}
	pf, pf86, la := os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), os.Getenv("LocalAppData")
	var c []string
	for _, base := range []string{pf86, pf} {
		if base != "" {
			c = append(c, filepath.Join(base, "Microsoft", "Edge", "Application", "msedge.exe"))
		}
	}
	for _, base := range []string{pf, pf86, la} {
		if base != "" {
			c = append(c, filepath.Join(base, "Google", "Chrome", "Application", "chrome.exe"))
		}
	}
	for _, base := range []string{pf, la} {
		if base != "" {
			c = append(c, filepath.Join(base, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"))
		}
	}
	for _, p := range c {
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p
		}
	}
	for _, n := range []string{"msedge", "chrome", "google-chrome", "chromium"} {
		if p, err := exec.LookPath(n); err == nil {
			return p
		}
	}
	return ""
}

func (a *App) openWindow(addr string) {
	u := fmt.Sprintf("http://%s/?k=%s", addr, a.token)
	b := findBrowser()
	if b == "" {
		openURL(u)
		return
	}
	prof := a.path("webview")
	args := []string{"--app=" + u, "--user-data-dir=" + prof, "--window-size=1180,700", "--no-first-run",
		"--no-default-browser-check", "--disable-sync", "--disable-features=Translate,msEdgeSidebarV2", "--hide-crash-restore-bubble"}
	c := exec.Command(b, args...)
	if err := c.Start(); err != nil {
		openURL(u)
		return
	}
	a.browser = c
}

// watchdog: когда окно закрыто и пингов нет, лаунчер завершается.
func (a *App) watchdog() {
	for {
		time.Sleep(3 * time.Second)
		a.mu.Lock()
		stale := a.pinged && time.Since(a.lastPing) > 25*time.Second
		a.mu.Unlock()
		if stale {
			a.shutdown()
		}
	}
}

type runInfo struct {
	Port  int    `json:"port"`
	Token string `json:"token"`
}
