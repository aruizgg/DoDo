package ui

import (
	"strings"
	"testing"
	"time"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/obsidian-manager/tui/internal/config"
	"github.com/obsidian-manager/tui/internal/markdown"
)

func newTestCalendarModel() Model {
	m := NewModel(config.Config{Path: "_ToDo.md"})
	m.mode = modeList
	m.tab = tabCalendar
	m.calDate = time.Date(2026, 12, 10, 12, 0, 0, 0, time.Local)

	btRaw := "---\nEstado: false\nFecha: 2026-12-10\nCategoría: \"[[MUIA.base]]\"\nSubcategoría: NLP\n---\n\n# Subtareas\n- [ ] Leer paper\n"
	bt := markdown.ParseBaseTask("Archivos/Tareas/Entrega NLP.md", "sha1", btRaw)
	m.baseTasks[bt.Path] = bt

	btDoneRaw := "---\nEstado: true\nFecha: 2026-12-10\nCategoría: \"[[Personal.base]]\"\n---\n"
	btDone := markdown.ParseBaseTask("Archivos/Tareas/Hecha.md", "sha2", btDoneRaw)
	m.baseTasks[btDone.Path] = btDone

	m.docs[docRecurring].doc = markdown.Parse("## Semanales\n- [ ] Limpiar escritorio @w:thu @2026-12-10\n")
	m.docs[docTodo].doc = markdown.Parse("## Hoy\n- [ ] Llamar dentista @2026-12-10\n- [ ] Sin fecha\n- [ ] Otro día @2026-12-15\n")
	return m
}

func TestCalendarEntriesByDate(t *testing.T) {
	m := newTestCalendarModel()
	byDate := m.calendarEntriesByDate()

	day10 := byDate["2026-12-10"]
	if len(day10) != 4 {
		t.Fatalf("expected 4 entries on 2026-12-10, got %d", len(day10))
	}
	// Open entries come first, ordered base -> recurring -> todo, then done entries
	if day10[0].kind != "base" || day10[0].title != "Entrega NLP" || day10[0].done {
		t.Errorf("unexpected first entry: %+v", day10[0])
	}
	if day10[1].kind != "recurring" || day10[1].title != "Limpiar escritorio" {
		t.Errorf("unexpected second entry: %+v", day10[1])
	}
	if day10[2].kind != "todo" || day10[2].title != "Llamar dentista" {
		t.Errorf("unexpected third entry: %+v", day10[2])
	}
	if day10[3].kind != "base" || !day10[3].done {
		t.Errorf("unexpected fourth entry (should be done): %+v", day10[3])
	}

	day15 := byDate["2026-12-15"]
	if len(day15) != 1 || day15[0].title != "Otro día" {
		t.Errorf("unexpected entries on 2026-12-15: %+v", day15)
	}
}

func TestCalendarNavigationAndActions(t *testing.T) {
	m := newTestCalendarModel()

	sendKey := func(k string) {
		var msg tea.KeyMsg
		switch k {
		case "enter":
			msg = tea.KeyMsg{Type: tea.KeyEnter}
		case "tab":
			msg = tea.KeyMsg{Type: tea.KeyTab}
		case "shift+tab":
			msg = tea.KeyMsg{Type: tea.KeyShiftTab}
		case " ":
			msg = tea.KeyMsg{Type: tea.KeySpace, Runes: []rune{' '}}
		default:
			msg = tea.KeyMsg{Type: tea.KeyRunes, Runes: []rune(k)}
		}
		updated, _ := m.Update(msg)
		m = updated.(Model)
	}

	// Move cursor down in day agenda (J) and back up (K)
	sendKey("J")
	if m.calTaskCursor != 1 {
		t.Fatalf("expected calTaskCursor=1 after J, got %d", m.calTaskCursor)
	}
	sendKey("K")
	if m.calTaskCursor != 0 {
		t.Fatalf("expected calTaskCursor=0 after K, got %d", m.calTaskCursor)
	}

	// Open BaseTask detail with enter
	sendKey("enter")
	if m.mode != modeBaseTaskDetail || m.detailPath != "Archivos/Tareas/Entrega NLP.md" {
		t.Fatalf("expected modeBaseTaskDetail for Entrega NLP, got mode=%v path=%q", m.mode, m.detailPath)
	}
	// Exit detail back to calendar
	sendKey("z")
	if m.mode != modeList || m.tab != tabCalendar {
		t.Fatalf("expected return to modeList/tabCalendar, got mode=%v tab=%v", m.mode, m.tab)
	}

	// Toggle BaseTask with Space
	sendKey(" ")
	if !m.baseTasks["Archivos/Tareas/Entrega NLP.md"].Estado {
		t.Fatalf("expected Entrega NLP Estado=true after Space toggle")
	}

	// Navigate day/week/month
	sendKey("l")
	if m.calDate.Format("2006-01-02") != "2026-12-11" {
		t.Fatalf("expected 2026-12-11 after l, got %s", m.calDate.Format("2006-01-02"))
	}
	sendKey("h")
	if m.calDate.Format("2006-01-02") != "2026-12-10" {
		t.Fatalf("expected 2026-12-10 after h, got %s", m.calDate.Format("2006-01-02"))
	}
	sendKey("j")
	if m.calDate.Format("2006-01-02") != "2026-12-17" {
		t.Fatalf("expected 2026-12-17 after j, got %s", m.calDate.Format("2006-01-02"))
	}
	sendKey("k")
	if m.calDate.Format("2006-01-02") != "2026-12-10" {
		t.Fatalf("expected 2026-12-10 after k, got %s", m.calDate.Format("2006-01-02"))
	}
	sendKey("]")
	if m.calDate.Format("2006-01-02") != "2027-01-10" {
		t.Fatalf("expected 2027-01-10 after ], got %s", m.calDate.Format("2006-01-02"))
	}
	sendKey("[")
	if m.calDate.Format("2006-01-02") != "2026-12-10" {
		t.Fatalf("expected 2026-12-10 after [, got %s", m.calDate.Format("2006-01-02"))
	}

	// Tab switching 1-7
	sendKey("7")
	if m.tab != tabLog {
		t.Fatalf("expected tabLog after 7, got %v", m.tab)
	}
	sendKey("3")
	if m.tab != tabCalendar {
		t.Fatalf("expected tabCalendar after 3, got %v", m.tab)
	}
}

func TestViewCalendarRendersGridAndFallback(t *testing.T) {
	m := newTestCalendarModel()
	out := m.View()

	for _, want := range []string{"3:CAL", "DICIEMBRE 2026", "# AGENDA · 2026-12-10", "Entrega NLP", "[z nota]"} {
		if !strings.Contains(out, want) {
			t.Errorf("expected calendar view to contain %q", want)
		}
	}

	// Move to an empty day and verify "# ESTE MES" fallback renders
	m.calDate = time.Date(2026, 12, 11, 12, 0, 0, 0, time.Local)
	outEmpty := m.View()
	for _, want := range []string{"# AGENDA · 2026-12-11", "sin tareas para este día", "# ESTE MES", "Otro día"} {
		if !strings.Contains(outEmpty, want) {
			t.Errorf("expected empty-day calendar view to contain %q", want)
		}
	}
}
