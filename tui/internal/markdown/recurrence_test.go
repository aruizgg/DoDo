package markdown

import (
	"strings"
	"testing"
)

func TestRecurrenceAndRoutineReset(t *testing.T) {
	// 2026-12-02 is Wednesday -> next Monday when done is 2026-12-07
	nextText, nextDue := RescheduleTaskText(
		"**Finanzas semanales** 🔁 every week on Monday when done 📅 2026-11-23",
		"2026-12-02",
	)
	if nextDue != "2026-12-07" {
		t.Fatalf("expected 2026-12-07, got %s", nextDue)
	}
	want := "**Finanzas semanales** 🔁 every week on Monday when done 📅 2026-12-07"
	if nextText != want {
		t.Fatalf("expected %q, got %q", want, nextText)
	}

	// Monthly without existing due date
	_, nextMonth := RescheduleTaskText("**Cortar pelo** 🔁 every month", "2026-12-02")
	if nextMonth != "2027-01-02" {
		t.Fatalf("expected 2027-01-02, got %s", nextMonth)
	}

	// Daily routine reset
	src := "---\nlast_reset: 2026-12-01\n---\n\n## Mañana\n- [x] Pesarse ✅ 2026-12-01\n- [ ] Ducharse\n"
	res := ResetRoutinesContent(src, "2026-12-02")
	if res.PrevDate != "2026-12-01" || res.TotalCount != 2 || len(res.CompletedNames) != 1 || res.CompletedNames[0] != "Pesarse" {
		t.Fatalf("unexpected reset result: %+v", res)
	}
	if GetLastResetDate(res.ResetContent) != "2026-12-02" {
		t.Fatalf("expected updated last_reset, got %s", GetLastResetDate(res.ResetContent))
	}
	if !strings.Contains(res.ResetContent, "- [ ] Pesarse") || strings.Contains(res.ResetContent, "✅") {
		t.Fatalf("unexpected reset content:\n%s", res.ResetContent)
	}

	if DeriveSiblingPath("00_System/_ToDo.md", "_Rutinas.md") != "00_System/_Rutinas.md" {
		t.Fatalf("sibling path mismatch")
	}
}
