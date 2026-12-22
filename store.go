package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

// writeFileAtomic пишет файл через временный и переименование: при сбое питания или падении
// на диске остаётся либо старая, либо новая версия целиком, но не обрывок.
func writeFileAtomic(path string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(path)
	_ = os.MkdirAll(dir, 0o755)
	tmp, err := os.CreateTemp(dir, filepath.Base(path)+".tmp*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	if _, err = tmp.Write(data); err == nil {
		err = tmp.Sync()
	}
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Chmod(name, perm)
	}
	if err == nil {
		err = os.Rename(name, path)
		if err != nil { // Windows не заменяет файл, который кто-то держит открытым
			_ = os.Remove(path)
			err = os.Rename(name, path)
		}
	}
	if err != nil {
		_ = os.Remove(name)
	}
	return err
}

// writeJSON сохраняет значение с резервной копией прошлой версии (path.bak).
func writeJSON(path string, v any, indent bool, perm os.FileMode) error {
	var b []byte
	var err error
	if indent {
		b, err = json.MarshalIndent(v, "", "  ")
	} else {
		b, err = json.Marshal(v)
	}
	if err != nil {
		return err
	}
	if old, rerr := os.ReadFile(path); rerr == nil && json.Valid(old) && len(old) > 2 {
		_ = writeFileAtomic(path+".bak", old, perm)
	}
	return writeFileAtomic(path, b, perm)
}

// readJSON читает файл; при повреждении пробует .bak, а испорченный файл откладывает рядом, не затирая.
func readJSON(path string, v any) (found bool) {
	b, err := os.ReadFile(path)
	if err != nil {
		return false
	}
	if json.Unmarshal(b, v) == nil {
		return true
	}
	_ = os.Rename(path, path+".corrupt-"+strconv.FormatInt(time.Now().Unix(), 10))
	if bb, e2 := os.ReadFile(path + ".bak"); e2 == nil && json.Unmarshal(bb, v) == nil {
		_ = writeFileAtomic(path, bb, 0o644)
		return true
	}
	return false
}
