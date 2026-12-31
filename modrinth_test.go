package main

import (
	"context"
	"crypto/sha1"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func isolate(t *testing.T) {
	o, m, d, c := modrinthOfficial, mcimModrinth, hedgeDelay, mr
	t.Cleanup(func() { modrinthOfficial, mcimModrinth, hedgeDelay, mr = o, m, d, c })
	hedgeDelay, mr = 50*time.Millisecond, newMrClient()
}

func srv(t *testing.T, h http.HandlerFunc) string {
	s := httptest.NewServer(h)
	t.Cleanup(s.Close)
	return s.URL
}

func TestModrinthHedgeAndBadAnswers(t *testing.T) {
	isolate(t)
	good := `{"hits":[{"project_id":"a"}],"total_hits":1}`
	modrinthOfficial = srv(t, func(w http.ResponseWriter, r *http.Request) { // молчит
		select {
		case <-r.Context().Done():
		case <-time.After(3 * time.Second):
		}
	})
	mcimModrinth = srv(t, func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, good) })
	s := Settings{MirrorAPI: srv(t, func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, `{"error":"x"}`) })}
	start := time.Now()
	b, err := mr.race(context.Background(), []string{modrinthOfficial, s.MirrorAPI, mcimModrinth}, "/search?query=")
	if err != nil || string(b) != good {
		t.Fatal(string(b), err)
	}
	if time.Since(start) > time.Second {
		t.Fatal("медленно", time.Since(start))
	}
	if got := mr.order([]string{modrinthOfficial, s.MirrorAPI, mcimModrinth}); got[0] != mcimModrinth {
		t.Fatal("рабочий адрес должен стать первым", got)
	}
}

func TestModrinthBest(t *testing.T) {
	f := []mrFile{{Filename: "x"}}
	v := []mrVersion{{ID: "alpha-quilt", Kind: "alpha", Loaders: []string{"quilt"}, Files: f},
		{ID: "rel-fabric", Kind: "release", Loaders: []string{"fabric"}, Files: f},
		{ID: "rel-old", Kind: "release", Loaders: []string{"fabric"}, Files: f}}
	if b, _ := mrBest(v, []string{"fabric"}); b.ID != "rel-fabric" {
		t.Fatal(b.ID)
	}
	if b, _ := mrBest(v, []string{"quilt", "fabric"}); b.ID != "alpha-quilt" {
		t.Fatal(b.ID)
	}
	if _, ok := mrBest(nil, nil); ok {
		t.Fatal("пусто")
	}
}

func TestInstallReplacesAndDeps(t *testing.T) {
	isolate(t)
	ver := "1"
	var base string
	file := func(n string) string {
		return fmt.Sprintf(`"files":[{"url":"%s/f/%s","filename":"%s","hashes":{"sha1":"%x"}}]`, base, n, n, sha1.Sum([]byte(n)))
	}
	base = srv(t, func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/f/"):
			io.WriteString(w, r.URL.Path[3:])
		case r.URL.Path == "/project/main/version":
			fmt.Fprintf(w, `[{"id":"v","loaders":["fabric"],%s,"dependencies":[{"project_id":"dep","dependency_type":"required"}]}]`, file("main-"+ver+".jar"))
		case r.URL.Path == "/project/dep/version":
			fmt.Fprintf(w, `[{"id":"d","loaders":["fabric"],%s,"dependencies":[{"project_id":"main","dependency_type":"required"}]}]`, file("dep-"+ver+".jar"))
		default:
			w.WriteHeader(404)
		}
	})
	modrinthOfficial, mcimModrinth = base, base
	a := &App{dataDir: t.TempDir()}
	s := Settings{MirrorAPI: base}
	e := Eff{MC: "1.21.1", Loader: "fabric"}
	install := func() {
		files, warn, err := a.installProject(context.Background(), s, e, "modrinth", "main", "mod", "", "")
		if err != nil || len(warn) > 0 {
			t.Fatal(files, warn, err)
		}
	}
	install()
	ver = "2"
	mr = newMrClient()
	install()
	ents, _ := os.ReadDir(filepath.Join(a.gameDirE(e), "mods"))
	var names []string
	for _, x := range ents {
		names = append(names, x.Name())
	}
	// мод обновился без дубликата, установленная зависимость не качается повторно
	if fmt.Sprint(names) != "[dep-1.jar main-2.jar]" {
		t.Fatal(names)
	}
}
