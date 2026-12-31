package main

import (
	"archive/zip"
	"os"
	"path/filepath"
	"testing"
)

func writeJar(t *testing.T, path string, files map[string]string) {
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	z := zip.NewWriter(f)
	for n, body := range files {
		w, _ := z.Create(n)
		w.Write([]byte(body))
	}
	z.Close()
}

func TestRanges(t *testing.T) {
	for _, c := range []struct {
		r, v string
		want bool
	}{
		{"*", "1", true}, {">=0.5.8 <0.6", "0.5.11+mc1.21", true}, {">=0.5.8 <0.6", "0.6.0", false},
		{"0.6.x", "0.6.13+mc1.21.1", true}, {"0.6.x", "0.7.0", false}, {"~0.5.8", "0.5.9", true}, {"~0.5.8", "0.6.0", false},
		{"0.5.3 || >=0.6", "0.5.3", true}, {"=0.5.3", "0.5.4", false},
	} {
		if got := fabricRange(c.r, c.v); got != c.want {
			t.Error("fabric", c.r, c.v, got)
		}
	}
	for _, c := range []struct {
		r, v string
		want bool
	}{{"[0.5,0.6)", "0.5.9", true}, {"[0.5,0.6)", "0.6", false}, {"[1.0]", "1.0.0", true}, {"(,1.0],[1.2,)", "1.1", false}, {"[47,)", "47.2.0", true}, {"1.0", "9", true}} {
		if got := mavenRange(c.r, c.v); got != c.want {
			t.Error("maven", c.r, c.v, got)
		}
	}
}

func TestReplaceModKeepsNeededVersion(t *testing.T) {
	a := &App{dataDir: t.TempDir()}
	g := a.path("game")
	mods := filepath.Join(g, "mods")
	os.MkdirAll(mods, 0o755)
	jar := func(n, body string) { writeJar(t, filepath.Join(mods, n), map[string]string{"fabric.mod.json": body}) }
	jar("sodium-old.jar", `{"id":"sodium","version":"0.5.11"}`)
	jar("iris.jar", `{"id":"iris","name":"Iris","version":"1.7","depends":{"sodium":"0.5.x"}}`)
	jar("sodium-new.jar", `{"id":"sodium","version":"0.6.0"}`)
	if err := a.replaceMod(g, "modrinth:mod:S", "sodium-new.jar", true); err == nil {
		t.Fatal("новая версия должна быть отклонена")
	}
	if !fileOK(filepath.Join(mods, "sodium-old.jar"), 0, "") || fileOK(filepath.Join(mods, "sodium-new.jar"), 0, "") {
		t.Fatal("должна остаться старая")
	}
	os.Remove(filepath.Join(mods, "iris.jar"))
	jar("sodium-new.jar", `{"id":"sodium","version":"0.6.0"}`)
	if err := a.replaceMod(g, "modrinth:mod:S", "sodium-new.jar", true); err != nil || fileOK(filepath.Join(mods, "sodium-old.jar"), 0, "") {
		t.Fatal("старая должна замениться", err)
	}
	writeJar(t, filepath.Join(mods, "f.jar"), map[string]string{"META-INF/mods.toml": "[[mods]]\nmodId=\"oculus\"\nversion=\"1.0\"\n[[dependencies.oculus]]\n modId = \"embeddium\"\n mandatory=true\n versionRange=\"[0.3,0.4)\"\n"})
	m, ok := readModMeta(filepath.Join(mods, "f.jar"))
	if !ok || m.ID != "oculus" || m.accepts("embeddium", "1.0") || !m.accepts("embeddium", "0.3.9") {
		t.Fatal(m, ok)
	}
}

func TestShaderReader(t *testing.T) {
	iris := []string{"iris", "optifine"}
	for loader, want := range map[string]string{"fabric": "iris", "quilt": "iris", "neoforge": "iris", "forge": "oculus"} {
		if got := shaderReader(iris, loader); got != want {
			t.Errorf("%s: %q, ждали %q", loader, got, want)
		}
	}
	if shaderReader([]string{"vanilla"}, "fabric") != "" || shaderReader([]string{"canvas"}, "fabric") != "canvas" {
		t.Error("vanilla/canvas")
	}
}
