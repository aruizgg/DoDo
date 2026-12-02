package markdown

import (
	"strings"
	"testing"
)

func TestRecurrenceAndRoutineReset(t *testing.T) {
	// Compact multi-day weekly (@w:mon,thu)
	if got := ComputeNextDueDate("@w:mon,thu", "", "2026-12-02"); got != "2026-12-03" {
		t.Fatalf("expected 2026-12-03, got %s", got)
	}
	if got := ComputeNextDueDate("@w:mon,thu", "", "2026-12-03"); got != "2026-12-07" {
		t.Fatalf("expected 2026-12-07, got %s", got)
	}

	// Compact monthly day & last day
	if got := ComputeNextDueDate("@m:15", "", "2026-12-02"); got != "2026-12-15" {
		t.Fatalf("expected 2026-12-15, got %s", got)
	}
	if got := ComputeNextDueDate("@m:last", "", "2027-02-01"); got != "2027-02-28" {
		t.Fatalf("expected 2027-02-28, got %s", got)
	}

	// Compact reschedule
	cText, cDue := RescheduleTaskText("Finanzas semanales @w:mon @2026-12-02", "2026-12-02")
	if cDue != "2026-12-07" || cText != "Finanzas semanales @w:mon @2026-12-07" {
		t.Fatalf("unexpected compact reschedule: %q (%s)", cText, cDue)
	}

	// Legacy backward-compatibility
	nextText, nextDue := RescheduleTaskText(
		"**Finanzas semanales** 🔁 every week on Monday when done 📅 2026-11-23",
		"2026-12-02",
	)
	if nextDue != "2026-12-07" || nextText != "**Finanzas semanales** 🔁 every week on Monday when done 📅 2026-12-07" {
		t.Fatalf("unexpected legacy reschedule: %q (%s)", nextText, nextDue)
	}

	if FormatRecurrenceBadge("@w:mon,thu") != "Lun, Jue" || FormatRecurrenceBadge("@m:last") != "fin de mes" {
		t.Fatalf("unexpected badges")
	}

	// Daily routine reset
	src := "---\nlast_reset: 2026-12-01\n---\n\n## Mañana\n- [x] Pesarse ✅ 2026-12-01\n- [ ] Ducharse\n"
	res := ResetRoutinesContent(src, "2026-12-02")
	if res.PrevDate != "2026-12-01" || res.TotalCount != 2 || len(res.CompletedNames) != 1 || res.CompletedNames[0] != "Pesarse" {
		t.Fatalf("unexpected reset result: %+v", res)
	}
	if GetLastResetDate(res.ResetContent) != "2026-12-02" || !strings.Contains(res.ResetContent, "- [ ] Pesarse") {
		t.Fatalf("unexpected reset content:\n%s", res.ResetContent)
	}
}
