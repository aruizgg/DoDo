//go:build windows

package main

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"unsafe"
)

func TestWin32StructSizes(t *testing.T) {
	if got := unsafe.Sizeof(consoleFontInfoEx{}); got != 84 {
		t.Fatalf("consoleFontInfoEx size = %d, want 84", got)
	}
	if got := unsafe.Sizeof(consoleScreenBufferInfoEx{}); got != 96 {
		t.Fatalf("consoleScreenBufferInfoEx size = %d, want 96", got)
	}
	if got := unsafe.Sizeof(propertyKey{}); got != 20 {
		t.Fatalf("propertyKey size = %d, want 20", got)
	}
	if got := unsafe.Sizeof(propVariant{}); got != 24 {
		t.Fatalf("propVariant size = %d, want 24", got)
	}
}

func TestFilterWTEnv(t *testing.T) {
	input := []string{
		"PATH=C:\\Windows",
		"WT_SESSION=abc-123",
		"wt_profile_id={guid}",
		"DODO_CONHOST=0",
		"USERPROFILE=C:\\Users\\test",
	}
	got := filterWTEnv(input)
	want := []string{
		"PATH=C:\\Windows",
		"USERPROFILE=C:\\Users\\test",
		"DODO_CONHOST=1",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("filterWTEnv() = %v, want %v", got, want)
	}
}

func TestIconResourcePath(t *testing.T) {
	dir := t.TempDir()
	exePath := filepath.Join(dir, "DoDo.exe")

	if got, want := iconResourcePath(exePath), exePath+",0"; got != want {
		t.Fatalf("without icon.ico: iconResourcePath() = %q, want %q", got, want)
	}

	icoPath := filepath.Join(dir, "icon.ico")
	if err := os.WriteFile(icoPath, []byte("ico"), 0o600); err != nil {
		t.Fatalf("failed creating temp icon.ico: %v", err)
	}

	if got, want := iconResourcePath(exePath), icoPath+",0"; got != want {
		t.Fatalf("with icon.ico: iconResourcePath() = %q, want %q", got, want)
	}
}
