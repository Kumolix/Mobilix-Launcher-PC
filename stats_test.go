package main

import (
	"os"
	"testing"
	"time"
)

func TestStatsAggregate(t *testing.T) {
	now := time.Date(2026, 12, 20, 15, 0, 0, 0, time.Local)
	at := func(d, h int) int64 { return time.Date(2026, 12, d, h, 0, 0, 0, time.Local).Unix() }
	d := statFile{Since: at(1, 0), Sessions: []statSess{
		{S: at(17, 10), E: at(17, 12), MC: "1.20.1", LD: "forge"},
		{S: at(18, 10), E: at(18, 11), MC: "1.20.1", LD: "forge"},
		{S: at(19, 20), E: at(20, 1), MC: "1.21.3", LD: "vanilla"}, // через полночь: 19 и 20
	}}
	g := statsAggregate(d, now)
	if g.TotalSec != (2+1+5)*3600 {
		t.Fatalf("total %d", g.TotalSec)
	}
	if g.FavVersion != "1.21.3" || g.FavLoader != "vanilla" {
		t.Fatalf("fav %s %s", g.FavVersion, g.FavLoader)
	}
	if g.Streak != 4 || g.BestStreak != 4 || g.DaysPlayed != 4 {
		t.Fatalf("streak %d best %d days %d", g.Streak, g.BestStreak, g.DaysPlayed)
	}
	if g.LongestSec != 5*3600 {
		t.Fatalf("longest %d", g.LongestSec)
	}
	// вчерашняя серия жива, а позавчерашняя уже оборвана
	g2 := statsAggregate(statFile{Sessions: []statSess{{S: at(18, 10), E: at(18, 11), MC: "1.20.1", LD: "vanilla"}}}, now)
	if g2.Streak != 0 {
		t.Fatalf("streak should be 0, got %d", g2.Streak)
	}
}

func TestParseCorelixVersions(t *testing.T) {
	got := parseCorelixVersions("\ufeff# версии\n1.21.3\r\n\n1.20.1 \n1.21.3\n")
	if len(got) != 2 || got[0] != "1.21.3" || got[1] != "1.20.1" {
		t.Fatalf("%q", got)
	}
}

func TestCorelixModsArgSeparator(t *testing.T) {
	c := &corelix{dir: "/b", tag: "v1"}
	if c.modsArg() != c.mods() {
		t.Fatal(c.modsArg())
	}
	c.fabricore = "/f"
	if want := c.mods() + string(os.PathListSeparator) + "/f"; c.modsArg() != want {
		t.Fatalf("%q != %q", c.modsArg(), want)
	}
}
