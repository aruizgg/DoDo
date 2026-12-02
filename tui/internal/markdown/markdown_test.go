package markdown

import (
	"strings"
	"testing"
)

func TestLosslessRoundTrip(t *testing.T) {
	src := strings.Join([]string{
		"---",
		"tags: [todo, daily]",
		"---",
		"",
		"# ToDo Diario",
		"",
		"> [!info] Nota importante de Obsidian",
		"",
		"## Hoy",
		"- [ ] Revisar PR #dev 📅 2026-12-03",
		"  - [ ] Comprobar tests unitarios",
		"- [x] Comprar café ✅ 2026-12-02",
		"",
		"```markdown",
		"- [ ] Esto NO es una tarea real, está en un bloque de código",
		"```",
		"",
		"## Largo plazo",
		"* [ ] Renovar DNI 📅 2027-01-15",
		"",
	}, "\n")

	doc := Parse(src)
	got := doc.Serialize()
	if got != src {
		t.Fatalf("round-trip mismatch:\n--- got ---\n%s\n--- want ---\n%s", got, src)
	}

	tasks := doc.Tasks()
	if len(tasks) != 4 {
		t.Fatalf("expected 4 tasks (ignoring code block), got %d", len(tasks))
	}
	if tasks[0].Section != "Hoy" || tasks[3].Section != "Largo plazo" {
		t.Fatalf("unexpected sections: %+v", tasks)
	}
}

func TestConcurrentConflictFreeMerge(t *testing.T) {
	// Base file on both Phone and Laptop
	base := "## Hoy\n- [ ] Tarea A\n- [ ] Tarea B\n\n## Compras\n- [ ] Leche\n"

	// Remote (Phone) already toggled Tarea A and added "Pan" under Compras
	remote := "## Hoy\n- [x] Tarea A\n- [ ] Tarea B\n\n## Compras\n- [ ] Leche\n- [ ] Pan\n"

	// Laptop was looking at base, toggled Tarea B and added "Tarea C" under Hoy
	baseDoc := Parse(base)
	tasks := baseDoc.Tasks()
	laptopOps := []Op{
		{Kind: OpToggle, Target: tasks[1].Ref(), Done: true},
		{Kind: OpAdd, Target: TaskRef{Section: "Hoy"}, NewText: "Tarea C"},
	}

	// On 409 Conflict, Laptop fetches remote and replays laptopOps cleanly:
	mergedDoc := Parse(remote)
	mergedDoc.ApplyOps(laptopOps)

	want := "## Hoy\n- [x] Tarea A\n- [x] Tarea B\n- [ ] Tarea C\n\n## Compras\n- [ ] Leche\n- [ ] Pan\n"
	if got := mergedDoc.Serialize(); got != want {
		t.Fatalf("merge mismatch:\n--- got ---\n%s\n--- want ---\n%s", got, want)
	}
}

func TestEditAndDeleteOps(t *testing.T) {
	src := "## Hoy\n- [ ] Vieja\n- [ ] Quitar\n"
	doc := Parse(src)
	tasks := doc.Tasks()

	doc.ApplyOps([]Op{
		{Kind: OpEdit, Target: tasks[0].Ref(), NewText: "Nueva 📅 2026-12-10"},
		{Kind: OpDelete, Target: tasks[1].Ref()},
	})

	want := "## Hoy\n- [ ] Nueva 📅 2026-12-10\n"
	if got := doc.Serialize(); got != want {
		t.Fatalf("edit/delete mismatch:\n--- got ---\n%s\n--- want ---\n%s", got, want)
	}
}

func TestSubtaskAddIndentOutdent(t *testing.T) {
	src := "## Hoy\n- [ ] Suples\n  - [ ] Mañana\n- [ ] Otra\n"
	doc := Parse(src)
	tasks := doc.Tasks()
	parentRef := tasks[0].Ref()

	doc.ApplyOps([]Op{
		{Kind: OpAdd, Target: TaskRef{Section: "Hoy"}, After: &parentRef, NewText: "Noche"},
		{Kind: OpIndent, Target: tasks[2].Ref()},
		{Kind: OpOutdent, Target: tasks[1].Ref()},
	})

	want := "## Hoy\n- [ ] Suples\n- [ ] Mañana\n  - [ ] Noche\n  - [ ] Otra\n"
	if got := doc.Serialize(); got != want {
		t.Fatalf("subtask ops mismatch:\n--- got ---\n%s\n--- want ---\n%s", got, want)
	}
}
