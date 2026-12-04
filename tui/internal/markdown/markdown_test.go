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

func TestDeleteParentRemovesSubtasks(t *testing.T) {
	src := "## Hoy\n- [ ] Suples\n  - [ ] Mañana\n    - [ ] Vitamina D\n  - [ ] Noche\n- [ ] Queda\n"
	doc := Parse(src)
	tasks := doc.Tasks()
	doc.ApplyOps([]Op{{Kind: OpDelete, Target: tasks[0].Ref()}})
	want := "## Hoy\n- [ ] Queda\n"
	if got := doc.Serialize(); got != want {
		t.Fatalf("delete parent mismatch:\n--- got ---\n%s\n--- want ---\n%s", got, want)
	}
}

func TestSmartParentSubtaskAutoToggle(t *testing.T) {
	src := strings.Join([]string{
		"## Hoy",
		"- [ ] Proyecto",
		"  - [ ] Fase 1",
		"    - [ ] Paso A",
		"  - [ ] Fase 2",
		"",
	}, "\n")

	doc := Parse(src)
	tasks := doc.Tasks()

	// Complete Paso A -> Fase 1 auto-completes, Proyecto still open because Fase 2 is open
	doc.ApplyOps([]Op{
		{Kind: OpToggle, Target: tasks[2].Ref(), Done: true},
	})
	want1 := strings.Join([]string{
		"## Hoy",
		"- [ ] Proyecto",
		"  - [x] Fase 1",
		"    - [x] Paso A",
		"  - [ ] Fase 2",
		"",
	}, "\n")
	if got := doc.Serialize(); got != want1 {
		t.Fatalf("after completing Paso A:\n--- got ---\n%s\n--- want ---\n%s", got, want1)
	}

	// Complete Fase 2 -> Proyecto auto-completes too
	doc.ApplyOps([]Op{
		{Kind: OpToggle, Target: tasks[3].Ref(), Done: true},
	})
	want2 := strings.Join([]string{
		"## Hoy",
		"- [x] Proyecto",
		"  - [x] Fase 1",
		"    - [x] Paso A",
		"  - [x] Fase 2",
		"",
	}, "\n")
	if got := doc.Serialize(); got != want2 {
		t.Fatalf("after completing Fase 2:\n--- got ---\n%s\n--- want ---\n%s", got, want2)
	}

	// Uncheck Paso A -> Fase 1 and Proyecto both auto-uncheck
	doc.ApplyOps([]Op{
		{Kind: OpToggle, Target: tasks[2].Ref(), Done: false},
	})
	want3 := strings.Join([]string{
		"## Hoy",
		"- [ ] Proyecto",
		"  - [ ] Fase 1",
		"    - [ ] Paso A",
		"  - [x] Fase 2",
		"",
	}, "\n")
	if got := doc.Serialize(); got != want3 {
		t.Fatalf("after unchecking Paso A:\n--- got ---\n%s\n--- want ---\n%s", got, want3)
	}
}

func TestMoveOrderBlockAware(t *testing.T) {
	src := strings.Join([]string{
		"## Hoy",
		"- [ ] Tarea A",
		"  - [ ] Sub A1",
		"  - [ ] Sub A2",
		"- [ ] Tarea B",
		"  - [ ] Sub B1",
		"- [ ] Tarea C",
		"",
	}, "\n")

	doc := Parse(src)
	tasks := doc.Tasks()

	// Move Tarea B (with Sub B1) up above Tarea A (with Sub A1, Sub A2)
	doc.ApplyOps([]Op{
		{Kind: OpMoveOrder, Target: tasks[3].Ref(), Direction: "up"},
	})
	wantUp := strings.Join([]string{
		"## Hoy",
		"- [ ] Tarea B",
		"  - [ ] Sub B1",
		"- [ ] Tarea A",
		"  - [ ] Sub A1",
		"  - [ ] Sub A2",
		"- [ ] Tarea C",
		"",
	}, "\n")
	if got := doc.Serialize(); got != wantUp {
		t.Fatalf("move up mismatch:\n--- got ---\n%s\n--- want ---\n%s", got, wantUp)
	}

	// Move Tarea A (with its subtasks) down below Tarea C
	doc.ApplyOps([]Op{
		{Kind: OpMoveOrder, Target: TaskRef{Section: "Hoy", Text: "Tarea A"}, Direction: "down"},
	})
	wantDown := strings.Join([]string{
		"## Hoy",
		"- [ ] Tarea B",
		"  - [ ] Sub B1",
		"- [ ] Tarea C",
		"- [ ] Tarea A",
		"  - [ ] Sub A1",
		"  - [ ] Sub A2",
		"",
	}, "\n")
	if got := doc.Serialize(); got != wantDown {
		t.Fatalf("move down mismatch:\n--- got ---\n%s\n--- want ---\n%s", got, wantDown)
	}
}

func TestMoveSectionBlockAware(t *testing.T) {
	src := strings.Join([]string{
		"## Hoy",
		"- [ ] Viaje",
		"  - [ ] Vuelos",
		"  - [ ] Hotel",
		"- [ ] Llamar banco",
		"",
	}, "\n")

	doc := Parse(src)
	tasks := doc.Tasks()

	// Move Viaje + subtasks to Próximamente (heading does not exist yet -> created)
	doc.ApplyOps([]Op{
		{Kind: OpMoveSection, Target: tasks[0].Ref(), NewSection: "Próximamente"},
	})
	wantProx := strings.Join([]string{
		"## Hoy",
		"- [ ] Llamar banco",
		"",
		"## Próximamente",
		"- [ ] Viaje",
		"  - [ ] Vuelos",
		"  - [ ] Hotel",
		"",
	}, "\n")
	if got := doc.Serialize(); got != wantProx {
		t.Fatalf("move to new Próximamente mismatch:\n--- got ---\n%s\n--- want ---\n%s", got, wantProx)
	}

	// Move Viaje + subtasks back to Hoy (existing heading)
	doc.ApplyOps([]Op{
		{Kind: OpMoveSection, Target: TaskRef{Section: "Próximamente", Text: "Viaje"}, NewSection: "Hoy"},
	})
	wantBack := strings.Join([]string{
		"## Hoy",
		"- [ ] Llamar banco",
		"- [ ] Viaje",
		"  - [ ] Vuelos",
		"  - [ ] Hotel",
		"",
		"## Próximamente",
		"",
	}, "\n")
	if got := doc.Serialize(); got != wantBack {
		t.Fatalf("move back to Hoy mismatch:\n--- got ---\n%s\n--- want ---\n%s", got, wantBack)
	}
}
