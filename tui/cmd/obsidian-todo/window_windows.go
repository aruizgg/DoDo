//go:build windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	appUserModelID = "DoDo.App"
	appDisplayName = "DoDo"

	// COLORREF values use 0x00BBGGRR byte order.
	tokyoNightBgBGR = uint32(0x00261B1A) // #1a1b26
	tokyoNightFgBGR = uint32(0x00F5CAC0) // #c0caf5

	wmSetIcon  = 0x0080
	iconSmall  = 0
	iconBig    = 1
	imageIcon  = 1
	lrLoadFile = 0x0010

	smCxIcon   = 11
	smCyIcon   = 12
	smCxSmIcon = 49
	smCySmIcon = 50

	sbBoth = 3

	dwmwaUseImmersiveDarkMode = 20
	dwmwaCaptionColor         = 35
	dwmwaTextColor            = 36

	coinitApartmentThreaded = 2
	vtLPWSTR                = 31

	pidAppUserModelRelaunchCommand     = 2
	pidAppUserModelRelaunchIcon        = 3
	pidAppUserModelRelaunchDisplayName = 4
	pidAppUserModelID                  = 5
)

var (
	// Keep loaded icon handles alive until process exit for WM_SETICON.
	appBigIcon   uintptr
	appSmallIcon uintptr

	kernel32DLL = windows.NewLazySystemDLL("kernel32.dll")
	user32DLL   = windows.NewLazySystemDLL("user32.dll")
	shell32DLL  = windows.NewLazySystemDLL("shell32.dll")
	ole32DLL    = windows.NewLazySystemDLL("ole32.dll")
	dwmapiDLL   = windows.NewLazySystemDLL("dwmapi.dll")

	procGetConsoleWindow             = kernel32DLL.NewProc("GetConsoleWindow")
	procGetConsoleProcessList        = kernel32DLL.NewProc("GetConsoleProcessList")
	procSetConsoleTitleW             = kernel32DLL.NewProc("SetConsoleTitleW")
	procSetConsoleOutputCP           = kernel32DLL.NewProc("SetConsoleOutputCP")
	procSetConsoleCP                 = kernel32DLL.NewProc("SetConsoleCP")
	procGetModuleHandleW             = kernel32DLL.NewProc("GetModuleHandleW")
	procSetCurrentConsoleFontEx      = kernel32DLL.NewProc("SetCurrentConsoleFontEx")
	procGetConsoleScreenBufferInfoEx = kernel32DLL.NewProc("GetConsoleScreenBufferInfoEx")
	procSetConsoleScreenBufferInfoEx = kernel32DLL.NewProc("SetConsoleScreenBufferInfoEx")

	procIsWindowVisible  = user32DLL.NewProc("IsWindowVisible")
	procLoadImageW       = user32DLL.NewProc("LoadImageW")
	procSendMessageW     = user32DLL.NewProc("SendMessageW")
	procGetSystemMetrics = user32DLL.NewProc("GetSystemMetrics")
	procShowScrollBar    = user32DLL.NewProc("ShowScrollBar")

	procSetCurrentProcessExplicitAppUserModelID = shell32DLL.NewProc("SetCurrentProcessExplicitAppUserModelID")
	procSHGetPropertyStoreForWindow             = shell32DLL.NewProc("SHGetPropertyStoreForWindow")

	procCoInitializeEx = ole32DLL.NewProc("CoInitializeEx")
	procCoUninitialize = ole32DLL.NewProc("CoUninitialize")

	procDwmSetWindowAttribute = dwmapiDLL.NewProc("DwmSetWindowAttribute")

	iidIPropertyStore = windows.GUID{
		Data1: 0x886d8eeb,
		Data2: 0x8cf2,
		Data3: 0x4446,
		Data4: [8]byte{0x8d, 0x02, 0xcd, 0xba, 0x1d, 0xbd, 0xcf, 0x99},
	}
	fmtidAppUserModel = windows.GUID{
		Data1: 0x9f4c2855,
		Data2: 0x9f79,
		Data3: 0x4b39,
		Data4: [8]byte{0xa8, 0xd0, 0xe1, 0xd4, 0x2d, 0xe1, 0xd5, 0xf3},
	}
)

type coord struct {
	X int16
	Y int16
}

type smallRect struct {
	Left   int16
	Top    int16
	Right  int16
	Bottom int16
}

type consoleFontInfoEx struct {
	cbSize     uint32
	nFont      uint32
	dwFontSize coord
	fontFamily uint32
	fontWeight uint32
	faceName   [32]uint16
}

type consoleScreenBufferInfoEx struct {
	cbSize              uint32
	size                coord
	cursorPosition      coord
	attributes          uint16
	window              smallRect
	maximumWindowSize   coord
	popupAttributes     uint16
	fullscreenSupported int32
	colorTable          [16]uint32
}

type propertyKey struct {
	fmtid windows.GUID
	pid   uint32
}

type propVariant struct {
	vt         uint16
	wReserved1 uint16
	wReserved2 uint16
	wReserved3 uint16
	pwszVal    uintptr
	pad        uintptr
}

type iPropertyStore struct {
	vtbl *iPropertyStoreVtbl
}

type iPropertyStoreVtbl struct {
	QueryInterface uintptr
	AddRef         uintptr
	Release        uintptr
	GetCount       uintptr
	GetAt          uintptr
	GetValue       uintptr
	SetValue       uintptr
	Commit         uintptr
}

func configureWindow() bool {
	setProcessAppUserModelID(appUserModelID)

	hOut, err := windows.GetStdHandle(windows.STD_OUTPUT_HANDLE)
	if err != nil || hOut == 0 || hOut == windows.InvalidHandle {
		return false
	}
	var mode uint32
	if err := windows.GetConsoleMode(hOut, &mode); err != nil {
		return false
	}

	procCount := consoleProcessCount()
	if procCount > 1 {
		setConsoleTitle(appDisplayName)
		return false
	}
	if procCount != 1 {
		return false
	}

	hwnd := getConsoleWindow()
	visible := hwnd != 0 && isWindowVisible(hwnd)
	inWT := os.Getenv("WT_SESSION") != ""

	exePath, exeErr := os.Executable()
	if (inWT || !visible) && os.Getenv("DODO_CONHOST") == "" && exeErr == nil {
		cmd := exec.Command(conhostExecutable(), append([]string{exePath}, os.Args[1:]...)...)
		cmd.Env = filterWTEnv(os.Environ())
		cmd.SysProcAttr = &syscall.SysProcAttr{
			CreationFlags: windows.DETACHED_PROCESS | windows.CREATE_NEW_PROCESS_GROUP,
		}
		if cmd.Start() == nil {
			return true
		}
	}

	if hwnd != 0 && visible {
		setConsoleTitle(appDisplayName)
		procSetConsoleOutputCP.Call(65001)
		procSetConsoleCP.Call(65001)

		if exeErr == nil {
			setWindowAppProperties(hwnd, exePath)
		}
		applyWindowIcons(hwnd, exePath)
		applyDwmTitlebar(hwnd)
		applyConsoleFont(hOut)
		applyConsolePaletteAndSize(hOut, hwnd)
	}

	return false
}

func filterWTEnv(env []string) []string {
	out := make([]string, 0, len(env)+1)
	for _, entry := range env {
		key, _, _ := strings.Cut(entry, "=")
		if strings.EqualFold(key, "WT_SESSION") ||
			strings.EqualFold(key, "WT_PROFILE_ID") ||
			strings.EqualFold(key, "DODO_CONHOST") {
			continue
		}
		out = append(out, entry)
	}
	out = append(out, "DODO_CONHOST=1")
	return out
}

func iconResourcePath(exePath string) string {
	icoPath := filepath.Join(filepath.Dir(exePath), "icon.ico")
	if info, err := os.Stat(icoPath); err == nil && !info.IsDir() {
		return icoPath + ",0"
	}
	return exePath + ",0"
}

func conhostExecutable() string {
	sysRoot := os.Getenv("SystemRoot")
	if sysRoot == "" {
		sysRoot = `C:\Windows`
	}
	return filepath.Join(sysRoot, "System32", "conhost.exe")
}

func consoleProcessCount() uint32 {
	var pids [4]uint32
	r0, _, _ := procGetConsoleProcessList.Call(uintptr(unsafe.Pointer(&pids[0])), uintptr(len(pids)))
	return uint32(r0)
}

func getConsoleWindow() uintptr {
	r0, _, _ := procGetConsoleWindow.Call()
	return r0
}

func isWindowVisible(hwnd uintptr) bool {
	r0, _, _ := procIsWindowVisible.Call(hwnd)
	return r0 != 0
}

func setConsoleTitle(title string) {
	p, err := windows.UTF16PtrFromString(title)
	if err != nil {
		return
	}
	procSetConsoleTitleW.Call(uintptr(unsafe.Pointer(p)))
	runtime.KeepAlive(p)
}

func setProcessAppUserModelID(appID string) {
	p, err := windows.UTF16PtrFromString(appID)
	if err != nil {
		return
	}
	procSetCurrentProcessExplicitAppUserModelID.Call(uintptr(unsafe.Pointer(p)))
	runtime.KeepAlive(p)
}

func setWindowAppProperties(hwnd uintptr, exePath string) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	hrCo, _, _ := procCoInitializeEx.Call(0, coinitApartmentThreaded)
	if int32(hrCo) == 0 || int32(hrCo) == 1 {
		defer procCoUninitialize.Call()
	}

	var store *iPropertyStore
	hr, _, _ := procSHGetPropertyStoreForWindow.Call(
		hwnd,
		uintptr(unsafe.Pointer(&iidIPropertyStore)),
		uintptr(unsafe.Pointer(&store)),
	)
	if int32(hr) != 0 || store == nil {
		return
	}
	defer syscall.SyscallN(store.vtbl.Release, uintptr(unsafe.Pointer(store)))

	setPropString(store, pidAppUserModelID, appUserModelID)
	setPropString(store, pidAppUserModelRelaunchCommand, fmt.Sprintf(`"%s" "%s"`, conhostExecutable(), exePath))
	setPropString(store, pidAppUserModelRelaunchIcon, iconResourcePath(exePath))
	setPropString(store, pidAppUserModelRelaunchDisplayName, appDisplayName)

	syscall.SyscallN(store.vtbl.Commit, uintptr(unsafe.Pointer(store)))
}

func setPropString(store *iPropertyStore, pid uint32, value string) {
	u16, err := windows.UTF16PtrFromString(value)
	if err != nil {
		return
	}
	key := propertyKey{
		fmtid: fmtidAppUserModel,
		pid:   pid,
	}
	pv := propVariant{
		vt:      vtLPWSTR,
		pwszVal: uintptr(unsafe.Pointer(u16)),
	}
	syscall.SyscallN(
		store.vtbl.SetValue,
		uintptr(unsafe.Pointer(store)),
		uintptr(unsafe.Pointer(&key)),
		uintptr(unsafe.Pointer(&pv)),
	)
	runtime.KeepAlive(u16)
	runtime.KeepAlive(&key)
	runtime.KeepAlive(&pv)
}

func applyWindowIcons(hwnd uintptr, exePath string) {
	hMod, _, _ := procGetModuleHandleW.Call(0)
	cxBig := getSystemMetrics(smCxIcon)
	cyBig := getSystemMetrics(smCyIcon)
	cxSmall := getSystemMetrics(smCxSmIcon)
	cySmall := getSystemMetrics(smCySmIcon)

	if h := loadAppIcon(hMod, exePath, cxBig, cyBig); h != 0 {
		appBigIcon = h
		procSendMessageW.Call(hwnd, wmSetIcon, iconBig, appBigIcon)
	}
	if h := loadAppIcon(hMod, exePath, cxSmall, cySmall); h != 0 {
		appSmallIcon = h
		procSendMessageW.Call(hwnd, wmSetIcon, iconSmall, appSmallIcon)
	}
}

func getSystemMetrics(index int) uintptr {
	r0, _, _ := procGetSystemMetrics.Call(uintptr(index))
	return r0
}

func loadAppIcon(hMod uintptr, exePath string, cx, cy uintptr) uintptr {
	if hMod != 0 {
		h, _, _ := procLoadImageW.Call(hMod, 1, imageIcon, cx, cy, 0)
		if h != 0 {
			return h
		}
	}
	if exePath == "" {
		return 0
	}
	icoPath := filepath.Join(filepath.Dir(exePath), "icon.ico")
	info, err := os.Stat(icoPath)
	if err != nil || info.IsDir() {
		return 0
	}
	p, err := windows.UTF16PtrFromString(icoPath)
	if err != nil {
		return 0
	}
	h, _, _ := procLoadImageW.Call(0, uintptr(unsafe.Pointer(p)), imageIcon, cx, cy, lrLoadFile)
	runtime.KeepAlive(p)
	return h
}

func applyDwmTitlebar(hwnd uintptr) {
	dark := int32(1)
	procDwmSetWindowAttribute.Call(hwnd, dwmwaUseImmersiveDarkMode, uintptr(unsafe.Pointer(&dark)), unsafe.Sizeof(dark))

	bg := tokyoNightBgBGR
	procDwmSetWindowAttribute.Call(hwnd, dwmwaCaptionColor, uintptr(unsafe.Pointer(&bg)), unsafe.Sizeof(bg))

	fg := tokyoNightFgBGR
	procDwmSetWindowAttribute.Call(hwnd, dwmwaTextColor, uintptr(unsafe.Pointer(&fg)), unsafe.Sizeof(fg))
}

func applyConsoleFont(hOut windows.Handle) {
	var cfi consoleFontInfoEx
	cfi.cbSize = uint32(unsafe.Sizeof(cfi))
	cfi.dwFontSize = coord{X: 0, Y: 18}
	cfi.fontFamily = 54
	cfi.fontWeight = 400
	face, err := windows.UTF16FromString("Cascadia Mono")
	if err != nil {
		return
	}
	copy(cfi.faceName[:], face)
	procSetCurrentConsoleFontEx.Call(uintptr(hOut), 0, uintptr(unsafe.Pointer(&cfi)))
}

func applyConsolePaletteAndSize(hOut windows.Handle, hwnd uintptr) {
	var csbi consoleScreenBufferInfoEx
	csbi.cbSize = uint32(unsafe.Sizeof(csbi))
	r0, _, _ := procGetConsoleScreenBufferInfoEx.Call(uintptr(hOut), uintptr(unsafe.Pointer(&csbi)))
	if r0 != 0 {
		cols := csbi.window.Right - csbi.window.Left + 1
		rows := csbi.window.Bottom - csbi.window.Top + 1
		if csbi.maximumWindowSize.X > 0 && cols > csbi.maximumWindowSize.X {
			cols = csbi.maximumWindowSize.X
		}
		if csbi.maximumWindowSize.Y > 0 && rows > csbi.maximumWindowSize.Y {
			rows = csbi.maximumWindowSize.Y
		}
		if cols < 1 {
			cols = 80
		}
		if rows < 1 {
			rows = 25
		}

		csbi.size = coord{X: cols, Y: rows}
		// SetConsoleScreenBufferInfoEx treats Right/Bottom as exclusive, whereas
		// GetConsoleScreenBufferInfoEx returns them inclusive.
		csbi.window.Right = csbi.window.Left + cols
		csbi.window.Bottom = csbi.window.Top + rows
		csbi.colorTable[0] = tokyoNightBgBGR
		csbi.colorTable[7] = tokyoNightFgBGR
		csbi.attributes = 0x07
		procSetConsoleScreenBufferInfoEx.Call(uintptr(hOut), uintptr(unsafe.Pointer(&csbi)))
	}
	procShowScrollBar.Call(hwnd, sbBoth, 0)
}
