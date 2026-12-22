package main

import (
	"os"
	"path/filepath"
	"sync"
)

// ---------- журнал ----------

type Logger struct {
	mu    sync.Mutex
	lines []string
	base  int
	file  *os.File
}

func newLogger() *Logger { return &Logger{} }

func (l *Logger) add(s string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.lines = append(l.lines, s)
	if len(l.lines) > 6000 {
		cut := len(l.lines) - 5000
		l.lines = append([]string(nil), l.lines[cut:]...)
		l.base += cut
	}
	if l.file != nil {
		_, _ = l.file.WriteString(s + "\n")
	}
}

func (l *Logger) since(n int) ([]string, int) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if n < l.base {
		n = l.base
	}
	i := n - l.base
	if i > len(l.lines) {
		i = len(l.lines)
	}
	return append([]string(nil), l.lines[i:]...), l.base + len(l.lines)
}

// rotate: предыдущий запуск -> previous.log, новый latest.log.
func (a *App) rotateLog() {
	d := a.path("logs")
	_ = os.MkdirAll(d, 0o755)
	a.lg.mu.Lock()
	if a.lg.file != nil {
		_ = a.lg.file.Close()
	}
	_ = os.Remove(filepath.Join(d, "previous.log"))
	_ = os.Rename(filepath.Join(d, "latest.log"), filepath.Join(d, "previous.log"))
	f, _ := os.Create(filepath.Join(d, "latest.log"))
	a.lg.file = f
	a.lg.mu.Unlock()
}
