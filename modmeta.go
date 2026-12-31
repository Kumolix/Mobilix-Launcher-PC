package main

// Что мод требует от других модов — по описанию внутри jar (fabric.mod.json, mods.toml).
// Нужно, чтобы не заменить версию, без которой другой установленный мод не запустится.

import (
	"archive/zip"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type modMeta struct {
	ID, Name, Version string
	Maven             bool                // диапазоны в записи Forge/NeoForge: [1.0,2.0)
	Depends           map[string][]string // id -> варианты (достаточно любого)
}

func zipText(z *zip.ReadCloser, name string) []byte {
	for _, f := range z.File {
		if f.Name == name {
			r, err := f.Open()
			if err != nil {
				return nil
			}
			defer r.Close()
			b, _ := io.ReadAll(io.LimitReader(r, 1<<20))
			return b
		}
	}
	return nil
}

func readModMeta(jar string) (modMeta, bool) {
	m := modMeta{Depends: map[string][]string{}}
	z, err := zip.OpenReader(jar)
	if err != nil {
		return m, false
	}
	defer z.Close()
	if b := zipText(z, "fabric.mod.json"); b != nil {
		var x struct {
			ID      string                     `json:"id"`
			Name    string                     `json:"name"`
			Version string                     `json:"version"`
			Depends map[string]json.RawMessage `json:"depends"`
		}
		// в описаниях встречаются переносы строк внутри строк — заменяем их пробелами
		clean := strings.NewReplacer("\r", " ", "\n", " ", "\t", " ").Replace(string(b))
		if json.Unmarshal([]byte(clean), &x) != nil || x.ID == "" {
			return m, false
		}
		m.ID, m.Name, m.Version = x.ID, x.Name, x.Version
		for id, raw := range x.Depends {
			var one string
			var many []string
			if json.Unmarshal(raw, &one) == nil {
				m.Depends[id] = []string{one}
			} else if json.Unmarshal(raw, &many) == nil {
				m.Depends[id] = many
			}
		}
		return m, true
	}
	b := zipText(z, "META-INF/neoforge.mods.toml")
	if b == nil {
		b = zipText(z, "META-INF/mods.toml")
	}
	if b == nil {
		return m, false
	}
	m.Maven = true
	section, dep, rng, required := "", "", "", true
	flush := func() {
		if dep != "" && rng != "" && required {
			m.Depends[dep] = []string{rng}
		}
		dep, rng, required = "", "", true
	}
	for _, line := range strings.Split(string(b), "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "[") {
			flush()
			section = line
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		k, v = strings.TrimSpace(k), strings.TrimSpace(v)
		if len(v) > 1 && (v[0] == '"' || v[0] == '\'') {
			if i := strings.IndexByte(v[1:], v[0]); i >= 0 {
				v = v[1 : i+1]
			}
		} else {
			v, _, _ = strings.Cut(v, " ")
		}
		switch {
		case section == "[[mods]]" && k == "modId" && m.ID == "":
			m.ID = v
		case section == "[[mods]]" && k == "version" && m.Version == "":
			m.Version = v
		case section == "[[mods]]" && k == "displayName" && m.Name == "":
			m.Name = v
		case strings.HasPrefix(section, "[[dependencies.") && k == "modId":
			dep = v
		case strings.HasPrefix(section, "[[dependencies.") && k == "versionRange":
			rng = v
		case strings.HasPrefix(section, "[[dependencies.") && (k == "mandatory" && v == "false" || k == "type" && v != "required"):
			required = false
		}
	}
	flush()
	if strings.Contains(m.Version, "${") {
		m.Version = ""
		for _, l := range strings.Split(string(zipText(z, "META-INF/MANIFEST.MF")), "\n") {
			if v, ok := strings.CutPrefix(l, "Implementation-Version:"); ok {
				m.Version = strings.TrimSpace(v)
			}
		}
	}
	return m, m.ID != ""
}

func modVerParts(v string) []int {
	v, _, _ = strings.Cut(v, "+")
	v, _, _ = strings.Cut(v, "-")
	var out []int
	for _, p := range strings.Split(v, ".") {
		n, _ := strconv.Atoi(p)
		out = append(out, n)
	}
	return out
}

func modCmpVer(a, b string) int {
	x, y := modVerParts(a), modVerParts(b)
	for i := 0; i < max(len(x), len(y)); i++ {
		var p, q int
		if i < len(x) {
			p = x[i]
		}
		if i < len(y) {
			q = y[i]
		}
		if p != q {
			if p < q {
				return -1
			}
			return 1
		}
	}
	return 0
}

// samePrefix — первые n частей версии совпадают (для ~ ^ и 1.2.x).
func samePrefix(v string, want []string) bool {
	have := modVerParts(v)
	for i, w := range want {
		if w == "x" || w == "X" || w == "*" {
			break
		}
		n, _ := strconv.Atoi(w)
		if i >= len(have) && n != 0 || i < len(have) && have[i] != n {
			return false
		}
	}
	return true
}

func fabricRange(rng, v string) bool {
	for _, alt := range strings.Split(rng, "||") {
		ok := true
		for _, c := range strings.Fields(alt) {
			op := c[:len(c)-len(strings.TrimLeft(c, "<>=~^"))]
			x := c[len(op):]
			base, _, _ := strings.Cut(x, "-")
			base, _, _ = strings.Cut(base, "+")
			parts := strings.Split(base, ".")
			switch op {
			case ">=":
				ok = ok && modCmpVer(v, x) >= 0
			case "<=":
				ok = ok && modCmpVer(v, x) <= 0
			case ">":
				ok = ok && modCmpVer(v, x) > 0
			case "<":
				ok = ok && modCmpVer(v, x) < 0
			case "~":
				ok = ok && modCmpVer(v, x) >= 0 && samePrefix(v, parts[:min(2, len(parts))])
			case "^":
				ok = ok && modCmpVer(v, x) >= 0 && samePrefix(v, parts[:1])
			default:
				if x == "*" {
					continue
				}
				if strings.ContainsAny(base, "xX*") {
					ok = ok && samePrefix(v, parts)
				} else {
					ok = ok && modCmpVer(v, x) == 0
				}
			}
		}
		if ok {
			return true
		}
	}
	return false
}

// mavenRange: "[1,2)", "[1.5]", "(,1.0],[1.2,)"; голое "1.0" — любая версия.
func mavenRange(rng, v string) bool {
	rng = strings.ReplaceAll(rng, " ", "")
	if !strings.ContainsAny(rng, "[(") {
		return true
	}
	for len(rng) > 0 {
		end := strings.IndexAny(rng, "])")
		if end < 1 {
			break
		}
		open, body, cl := rng[0], rng[1:end], rng[end]
		rng = strings.TrimPrefix(rng[end+1:], ",")
		lo, hi, two := strings.Cut(body, ",")
		if !two {
			if modCmpVer(v, lo) == 0 {
				return true
			}
			continue
		}
		okLo := lo == "" || modCmpVer(v, lo) > 0 || open == '[' && modCmpVer(v, lo) == 0
		okHi := hi == "" || modCmpVer(v, hi) < 0 || cl == ']' && modCmpVer(v, hi) == 0
		if okLo && okHi {
			return true
		}
	}
	return false
}

func (m modMeta) accepts(id, ver string) bool {
	alts, ok := m.Depends[id]
	if !ok || ver == "" {
		return true
	}
	for _, r := range alts {
		if m.Maven && mavenRange(r, ver) || !m.Maven && fabricRange(r, ver) {
			return true
		}
	}
	return false
}

// modJars — описания включённых модов папки: имя файла -> описание.
func modJars(modsDir string) map[string]modMeta {
	out := map[string]modMeta{}
	ents, _ := os.ReadDir(modsDir)
	for _, e := range ents {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".jar") {
			if m, ok := readModMeta(filepath.Join(modsDir, e.Name())); ok {
				out[e.Name()] = m
			}
		}
	}
	return out
}

// neededBy — кто из остальных модов работает со старой версией мода id, но не примет новую.
// skip — заменяемые файлы и новый файл.
func neededBy(jars map[string]modMeta, id, oldVer, newVer string, skip map[string]bool) []string {
	var out []string
	for name, m := range jars {
		if skip[name] || m.ID == id {
			continue
		}
		if _, ok := m.Depends[id]; ok && m.accepts(id, oldVer) && !m.accepts(id, newVer) {
			if m.Name != "" {
				name = m.Name
			}
			out = append(out, name)
		}
	}
	return out
}
