package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sync/atomic"
	"time"
)

var sseClients atomic.Int32

// hEvents — поток серверных событий (SSE): статус задач, строки журнала и «настройки изменились».
// Интерфейс получает изменения сразу, без постоянного опроса.
func (a *App) hEvents(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		jerr(w, 500, "no streaming")
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Accel-Buffering", "no")
	sseClients.Add(1)
	defer sseClients.Add(-1)
	send := func(ev string, v any) bool {
		b, _ := json.Marshal(v)
		_, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", ev, b)
		fl.Flush()
		return err == nil
	}
	from := 0
	if n, err := fmt.Sscanf(r.URL.Query().Get("log"), "%d", &from); n == 0 || err != nil {
		_, from = a.lg.since(1 << 30) // новые подписчики получают журнал с текущего места; историю даёт /api/log
	}
	var lastSt []byte
	lastRev := -1
	tick := time.NewTicker(150 * time.Millisecond)
	defer tick.Stop()
	beat := time.NewTicker(10 * time.Second)
	defer beat.Stop()
	ctx := r.Context()
	for {
		st, _ := json.Marshal(a.status())
		if string(st) != string(lastSt) {
			lastSt = st
			if _, err := fmt.Fprintf(w, "event: status\ndata: %s\n\n", st); err != nil {
				return
			}
			fl.Flush()
		}
		a.mu.Lock()
		rev, upd := a.rev, a.updateTag
		a.mu.Unlock()
		if rev != lastRev {
			lastRev = rev
			if !send("rev", map[string]any{"rev": rev, "update": upd}) {
				return
			}
		}
		if lines, next := a.lg.since(from); len(lines) > 0 {
			from = next
			if !send("log", map[string]any{"lines": lines, "next": next}) {
				return
			}
		}
		a.mu.Lock()
		a.lastPing, a.pinged = time.Now(), true
		a.mu.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-beat.C:
			_, _ = fmt.Fprint(w, ": hb\n\n")
			fl.Flush()
		case <-tick.C:
		}
	}
}
