//go:build windows

package main

import (
	"syscall"
	"unsafe"

	webview2 "github.com/jchv/go-webview2"
)

const winTitle = "Mobilix"

// runNative открывает собственное окно с WebView2 (как у Modrinth App) и блокируется до закрытия окна.
// Возвращает false, если WebView2 недоступен: тогда лаунчер откроется в окне браузера.
func (a *App) runNative(url string) bool {
	w := webview2.NewWithOptions(webview2.WebViewOptions{
		AutoFocus: true,
		DataPath:  a.path("webview2"),
		WindowOptions: webview2.WindowOptions{
			Title:  winTitle,
			Width:  1180,
			Height: 700,
			IconId: 1,
			Center: true,
		},
	})
	if w == nil {
		a.lg.add("[Mobilix] WebView2 not available, using browser window")
		return false
	}
	defer w.Destroy()
	w.SetSize(1180, 700, webview2.HintNone)
	w.Navigate(url)
	w.Run()
	return true
}

// focusWindow выводит на передний план уже открытое окно Mobilix.
func focusWindow() bool {
	u := syscall.NewLazyDLL("user32.dll")
	find := u.NewProc("FindWindowW")
	title, _ := syscall.UTF16PtrFromString(winTitle)
	hwnd, _, _ := find.Call(0, uintptr(unsafe.Pointer(title)))
	if hwnd == 0 {
		return false
	}
	u.NewProc("ShowWindow").Call(hwnd, 9) // SW_RESTORE
	u.NewProc("SetForegroundWindow").Call(hwnd)
	return true
}

var fsSaved struct {
	on    bool
	style uintptr
	rect  [4]int32
}

// toggleWinFullscreen переключает окно лаунчера в полноэкранный режим без рамки (и обратно). Возвращает новое состояние.
func toggleWinFullscreen() bool {
	u := syscall.NewLazyDLL("user32.dll")
	title, _ := syscall.UTF16PtrFromString(winTitle)
	hwnd, _, _ := u.NewProc("FindWindowW").Call(0, uintptr(unsafe.Pointer(title)))
	if hwnd == 0 {
		return false
	}
	const gwlStyle = ^uintptr(15) // -16
	getL, setL, setPos := u.NewProc("GetWindowLongPtrW"), u.NewProc("SetWindowLongPtrW"), u.NewProc("SetWindowPos")
	if !fsSaved.on {
		fsSaved.style, _, _ = getL.Call(hwnd, gwlStyle)
		u.NewProc("GetWindowRect").Call(hwnd, uintptr(unsafe.Pointer(&fsSaved.rect)))
		u.NewProc("ShowWindow").Call(hwnd, 9)
		setL.Call(hwnd, gwlStyle, fsSaved.style&^0x00CF0000&^0x00040000)
		w, _, _ := u.NewProc("GetSystemMetrics").Call(0)
		h, _, _ := u.NewProc("GetSystemMetrics").Call(1)
		setPos.Call(hwnd, 0, 0, 0, w, h, 0x0020|0x0040) // SWP_FRAMECHANGED|SWP_SHOWWINDOW
		fsSaved.on = true
	} else {
		setL.Call(hwnd, gwlStyle, fsSaved.style)
		r := fsSaved.rect
		setPos.Call(hwnd, 0, uintptr(r[0]), uintptr(r[1]), uintptr(r[2]-r[0]), uintptr(r[3]-r[1]), 0x0020|0x0040)
		fsSaved.on = false
	}
	return fsSaved.on
}
