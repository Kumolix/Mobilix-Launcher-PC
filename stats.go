package main

import (
	"encoding/json"
	"os"
	"sort"
	"sync"
	"time"
)

// Статистика игры: только локально, в stats.json рядом с настройками. Одна запись = один запуск игры
// (время считается, пока работает процесс игры; конец дописывается раз в минуту, чтобы вылет не терял сессию).

type statSess struct {
	S  int64  `json:"s"`
	E  int64  `json:"e"`
	MC string `json:"mc"`
	LD string `json:"ld"`
}

type statFile struct {
	Since    int64      `json:"since"` // с какого момента ведётся статистика
	Sessions []statSess `json:"sessions"`
}

type statsStore struct {
	mu   sync.Mutex
	path string
	d    statFile
}

func (a *App) statsLoad() *statsStore {
	a.stMu.Lock()
	defer a.stMu.Unlock()
	if a.stats != nil {
		return a.stats
	}
	st := &statsStore{path: a.path("stats.json")}
	if b, err := os.ReadFile(st.path); err == nil {
		_ = json.Unmarshal(b, &st.d)
	}
	if st.d.Since == 0 {
		st.d.Since = time.Now().Unix()
		st.saveLocked()
	}
	a.stats = st
	return st
}

func (st *statsStore) saveLocked() {
	if len(st.d.Sessions) > 5000 {
		st.d.Sessions = st.d.Sessions[len(st.d.Sessions)-5000:]
	}
	b, _ := json.Marshal(st.d)
	_ = os.WriteFile(st.path, b, 0o644)
}

// statsBegin начинает сессию и возвращает функцию завершения; пока игра идёт, конец обновляется раз в минуту.
func (a *App) statsBegin(mc, loader string) func() {
	st := a.statsLoad()
	if loader == "" {
		loader = "vanilla"
	}
	now := time.Now().Unix()
	st.mu.Lock()
	st.d.Sessions = append(st.d.Sessions, statSess{S: now, E: now, MC: mc, LD: loader})
	idx := len(st.d.Sessions) - 1
	st.saveLocked()
	st.mu.Unlock()
	stop := make(chan struct{})
	touch := func() {
		st.mu.Lock()
		if idx < len(st.d.Sessions) {
			st.d.Sessions[idx].E = time.Now().Unix()
			st.saveLocked()
		}
		st.mu.Unlock()
	}
	go func() {
		t := time.NewTicker(time.Minute)
		defer t.Stop()
		for {
			select {
			case <-t.C:
				touch()
			case <-stop:
				return
			}
		}
	}()
	var once sync.Once
	return func() { once.Do(func() { close(stop); touch() }) }
}

type statNamed struct {
	Name string `json:"name"`
	Sec  int64  `json:"sec"`
}

type statAgg struct {
	Since        int64       `json:"since"`
	Until        int64       `json:"until"`
	TotalSec     int64       `json:"totalSec"`
	Last14Sec    int64       `json:"last14Sec"`
	Sessions     int         `json:"sessions"`
	DaysPlayed   int         `json:"daysPlayed"`
	Streak       int         `json:"streak"`
	BestStreak   int         `json:"bestStreak"`
	LongestSec   int64       `json:"longestSec"`
	FavVersion   string      `json:"favVersion"`
	FavLoader    string      `json:"favLoader"`
	Versions     []statNamed `json:"versions"`
	Loaders      []statNamed `json:"loaders"`
	AvgSessionSc int64       `json:"avgSessionSec"`
	Hours        [24]int64   `json:"hours"`    // секунд игры по часам суток
	Weekdays     [7]int64    `json:"weekdays"` // по дням недели (0 = понедельник)
}

func dayKey(t time.Time) int { y, m, d := t.Date(); return y*10000 + int(m)*100 + d }

// statsAggregate считает итоги по сессиям на момент now.
func statsAggregate(d statFile, now time.Time) statAgg {
	g := statAgg{Since: d.Since, Until: now.Unix()}
	cut := now.Add(-14 * 24 * time.Hour).Unix()
	ver, ld := map[string]int64{}, map[string]int64{}
	days := map[int]bool{}
	for _, s := range d.Sessions {
		if s.E < s.S {
			continue
		}
		dur := s.E - s.S
		g.TotalSec += dur
		g.Sessions++
		if dur > g.LongestSec {
			g.LongestSec = dur
		}
		lo := s.S
		if lo < cut {
			lo = cut
		}
		if s.E > lo {
			g.Last14Sec += s.E - lo
		}
		if dur > 0 {
			ver[s.MC] += dur
			ld[s.LD] += dur
		}
		// распределение по часам суток и дням недели (по границам часов)
		for t := time.Unix(s.S, 0); t.Unix() < s.E; {
			next := t.Truncate(time.Hour).Add(time.Hour)
			if next.Unix() > s.E {
				next = time.Unix(s.E, 0)
			}
			sec := next.Unix() - t.Unix()
			g.Hours[t.Hour()] += sec
			g.Weekdays[(int(t.Weekday())+6)%7] += sec
			t = next
		}
		// дни, которых коснулась сессия
		a, b := time.Unix(s.S, 0), time.Unix(s.E, 0)
		for t := time.Date(a.Year(), a.Month(), a.Day(), 12, 0, 0, 0, a.Location()); dayKey(t) <= dayKey(b); t = t.AddDate(0, 0, 1) {
			days[dayKey(t)] = true
		}
	}
	g.DaysPlayed = len(days)
	if g.Sessions > 0 {
		g.AvgSessionSc = g.TotalSec / int64(g.Sessions)
	}
	g.Versions, g.FavVersion = statTop(ver)
	g.Loaders, g.FavLoader = statTop(ld)
	// серии дней
	keys := make([]int, 0, len(days))
	for k := range days {
		keys = append(keys, k)
	}
	sort.Ints(keys)
	run, best := 0, 0
	var prev time.Time
	for i, k := range keys {
		t := time.Date(k/10000, time.Month(k/100%100), k%100, 12, 0, 0, 0, now.Location())
		if i > 0 && dayKey(prev.AddDate(0, 0, 1)) == k {
			run++
		} else {
			run = 1
		}
		if run > best {
			best = run
		}
		prev = t
	}
	g.BestStreak = best
	// текущая серия жива, если играли сегодня или вчера
	today := dayKey(now)
	yest := dayKey(now.AddDate(0, 0, -1))
	if len(keys) > 0 && (keys[len(keys)-1] == today || keys[len(keys)-1] == yest) {
		cur := 0
		for t := time.Date(now.Year(), now.Month(), now.Day(), 12, 0, 0, 0, now.Location()); ; t = t.AddDate(0, 0, -1) {
			if days[dayKey(t)] {
				cur++
			} else if dayKey(t) == today {
				continue // сегодня ещё не играли
			} else {
				break
			}
			if cur > 4000 {
				break
			}
		}
		g.Streak = cur
	}
	return g
}

func statTop(m map[string]int64) ([]statNamed, string) {
	out := make([]statNamed, 0, len(m))
	for k, v := range m {
		out = append(out, statNamed{k, v})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Sec != out[j].Sec {
			return out[i].Sec > out[j].Sec
		}
		return out[i].Name < out[j].Name
	})
	fav := ""
	if len(out) > 0 {
		fav = out[0].Name
	}
	if len(out) > 8 {
		out = out[:8]
	}
	return out, fav
}
