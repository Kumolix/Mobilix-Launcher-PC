package main

import (
	"os"
	"path/filepath"
	"testing"
)

// Данные игроков из старых версий лаунчера должны читаться без потерь.
func TestOldSettingsKept(t *testing.T) {
	dir := t.TempDir()
	old := `{"lang":"en","nick":"Steve_01","selected":"1.21.3","loader":"fabric","ramMb":6144,"memAuto":false,
	"builds":[{"id":"abc","name":"Мой пак","mc":"1.20.1","loader":"forge","loaderVer":"47.2.0"}],
	"cThemes":[{"name":"T","colors":{"bg":"#000000"}}],"cSel":0,"ztNets":[{"id":"8056c2e21c000001","name":"x"}],"someFutureKey":1}`
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(old), 0o644); err != nil {
		t.Fatal(err)
	}
	a := &App{dataDir: dir, lg: newLogger()}
	a.loadSettings()
	s := a.settings()
	if s.Nick != "Steve_01" || s.Selected != "1.21.3" || s.Loader != "fabric" || s.RamMB != 6144 || s.MemAuto {
		t.Fatalf("настройки потеряны: %+v", s)
	}
	if len(s.Builds) != 1 || s.Builds[0].Name != "Мой пак" || len(s.CThemes) != 1 || len(s.ZtNets) != 1 {
		t.Fatalf("сборки/темы/сети потеряны: %+v", s)
	}
	if !s.Mirrors || s.Threads != 8 { // новые поля получают значения по умолчанию
		t.Fatalf("значения по умолчанию: %+v", s)
	}
}

func TestCorruptSettingsRestoredFromBackup(t *testing.T) {
	dir := t.TempDir()
	a := &App{dataDir: dir, lg: newLogger()}
	a.loadSettings()
	a.saveSettings(func(s *Settings) { s.Nick = "First" })
	a.saveSettings(func(s *Settings) { s.Nick = "Second" }) // «First» уходит в .bak
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"nick":`), 0o644); err != nil {
		t.Fatal(err)
	}
	b := &App{dataDir: dir, lg: newLogger()}
	b.loadSettings()
	if got := b.settings().Nick; got != "First" {
		t.Fatalf("после повреждения ждали копию, получили %q", got)
	}
	m, _ := filepath.Glob(filepath.Join(dir, "settings.json.corrupt-*"))
	if len(m) != 1 {
		t.Fatalf("испорченный файл должен быть сохранён рядом, найдено %d", len(m))
	}
}

func TestAtomicWriteReplaces(t *testing.T) {
	p := filepath.Join(t.TempDir(), "x.json")
	for _, v := range []string{"1", "22", "333"} {
		if err := writeFileAtomic(p, []byte(v), 0o644); err != nil {
			t.Fatal(err)
		}
		if b, _ := os.ReadFile(p); string(b) != v {
			t.Fatalf("got %q want %q", b, v)
		}
	}
	if m, _ := filepath.Glob(p + ".tmp*"); len(m) != 0 {
		t.Fatalf("остались временные файлы: %v", m)
	}
}
