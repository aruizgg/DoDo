package markdown

import (
	"strings"
	"testing"
)

func strPtr(s string) *string { return &s }
func boolPtr(b bool) *bool    { return &b }

func TestParseBaseTask_FullFormat(t *testing.T) {
	raw := "---\n" +
		"Fecha: 2027-01-14T12:00:00\n" +
		"Categoría: \"[[MUIA.base]]\"\n" +
		"Subcategoría: Redes Neuronales\n" +
		"Estado: false\n" +
		"Tipo: \"[[TAREAS.base]]\"\n" +
		"---\n" +
		"# Notas\n\n" +
		"| Col A | Col B |\n" +
		"| --- | --- |\n" +
		"| 1 | [[Enlace]] |\n\n" +
		"# Subtareas\n\n" +
		"- [ ] .\n" +
		"- [ ] Lavaparabrisas\n" +
		"- [x] Revisar paper\n"

	bt := ParseBaseTask("Archivos/Tareas/Práctica RNN.md", "abc123", raw)

	if bt.Path != "Archivos/Tareas/Práctica RNN.md" {
		t.Fatalf("unexpected Path: %q", bt.Path)
	}
	if bt.Name != "Práctica RNN" {
		t.Fatalf("unexpected Name: %q", bt.Name)
	}
	if bt.SHA != "abc123" {
		t.Fatalf("unexpected SHA: %q", bt.SHA)
	}
	if bt.Fecha != "2027-01-14T12:00:00" {
		t.Fatalf("unexpected Fecha: %q", bt.Fecha)
	}
	if bt.FechaDate != "2027-01-14" {
		t.Fatalf("unexpected FechaDate: %q", bt.FechaDate)
	}
	if bt.CategoriaRaw != "[[MUIA.base]]" {
		t.Fatalf("unexpected CategoriaRaw: %q", bt.CategoriaRaw)
	}
	if bt.CategoriaLabel != "MUIA" {
		t.Fatalf("unexpected CategoriaLabel: %q", bt.CategoriaLabel)
	}
	if !bt.IsMuia {
		t.Fatalf("expected IsMuia=true")
	}
	if bt.Subcategoria != "Redes Neuronales" {
		t.Fatalf("unexpected Subcategoria: %q", bt.Subcategoria)
	}
	if bt.Estado {
		t.Fatalf("expected Estado=false")
	}
	if !strings.Contains(bt.NotesBody, "| Col A | Col B |") || !strings.Contains(bt.NotesBody, "[[Enlace]]") {
		t.Fatalf("unexpected NotesBody: %q", bt.NotesBody)
	}
	if strings.Contains(bt.NotesBody, "# Subtareas") {
		t.Fatalf("NotesBody should not include # Subtareas: %q", bt.NotesBody)
	}
	if len(bt.Subtasks) != 2 {
		t.Fatalf("expected 2 subtasks (excluding '.'), got %d: %+v", len(bt.Subtasks), bt.Subtasks)
	}
	if bt.Subtasks[0].Text != "Lavaparabrisas" || bt.Subtasks[0].Done {
		t.Fatalf("unexpected first subtask: %+v", bt.Subtasks[0])
	}
	if bt.Subtasks[1].Text != "Revisar paper" || !bt.Subtasks[1].Done {
		t.Fatalf("unexpected second subtask: %+v", bt.Subtasks[1])
	}
}

func TestUpdateBaseTaskFrontmatter_LosslessBodyAndFields(t *testing.T) {
	body := "# Notas\n\n" +
		"Texto con **negrita**, `código` y tabla:\n\n" +
		"| Métrica | Valor |\n" +
		"| :--- | ---: |\n" +
		"| F1 | 0.94 |\n\n" +
		"Ver también [[Apuntes/Tema 3]]\n\n" +
		"# Subtareas\n\n" +
		"- [ ] Paso 1\n" +
		"  - [x] Subpaso 1.1\n"

	raw := "---\n" +
		"Fecha: 2027-01-14T12:00:00\n" +
		"Categoría: \"[[MUIA.base]]\"\n" +
		"Subcategoría: Redes Neuronales\n" +
		"Estado: false\n" +
		"Tipo: \"[[TAREAS.base]]\"\n" +
		"---\n" + body

	updated := UpdateBaseTaskFrontmatter(raw, BaseTaskPatch{
		Estado:       boolPtr(true),
		Fecha:        strPtr("2027-02-01"),
		Categoria:    strPtr("[[Personal.base]]"),
		Subcategoria: strPtr("Coche"),
	})

	// Body must be preserved byte-for-byte
	if !strings.HasSuffix(updated, "---\n"+body) {
		t.Fatalf("body was not preserved byte-for-byte!\ngot:\n%s", updated)
	}
	// Tipo must remain untouched
	if !strings.Contains(updated, `Tipo: "[[TAREAS.base]]"`) {
		t.Fatalf("Tipo was modified or dropped:\n%s", updated)
	}
	// [[...]] values must be quoted in YAML
	if !strings.Contains(updated, `Categoría: "[[Personal.base]]"`) {
		t.Fatalf("Categoría not quoted properly:\n%s", updated)
	}
	if !strings.Contains(updated, "Estado: true\n") {
		t.Fatalf("Estado not updated:\n%s", updated)
	}
	if !strings.Contains(updated, "Fecha: 2027-02-01\n") {
		t.Fatalf("Fecha not updated:\n%s", updated)
	}
	if !strings.Contains(updated, "Subcategoría: Coche\n") {
		t.Fatalf("Subcategoría not updated:\n%s", updated)
	}

	// Re-parse should reflect all updated fields
	bt := ParseBaseTask("Archivos/Tareas/Test.md", "sha", updated)
	if !bt.Estado || bt.FechaDate != "2027-02-01" || bt.CategoriaLabel != "Personal" || bt.IsMuia || bt.Subcategoria != "Coche" {
		t.Fatalf("re-parsed BaseTask mismatch: %+v", bt)
	}
}

func TestUpdateBaseTaskFrontmatter_CRLFAndMissingKey(t *testing.T) {
	body := "# Notas\r\n\r\nLinea 1\r\n"
	raw := "---\r\nTipo: \"[[TAREAS.base]]\"\r\n---\r\n" + body

	updated := UpdateBaseTaskFrontmatter(raw, BaseTaskPatch{
		Estado: boolPtr(true),
		Fecha:  strPtr("2026-12-20"),
	})

	if !strings.HasSuffix(updated, "---\r\n"+body) {
		t.Fatalf("CRLF body not preserved byte-for-byte: %q", updated)
	}
	if !strings.Contains(updated, "Estado: true\r\n") || !strings.Contains(updated, "Fecha: 2026-12-20\r\n") {
		t.Fatalf("missing keys were not inserted with CRLF: %q", updated)
	}
}

func TestCreateBaseTaskContent(t *testing.T) {
	content := CreateBaseTaskContent("2026-12-10", "[[MUIA.base]]", "NLP")
	bt := ParseBaseTask("Archivos/Tareas/Entrega NLP.md", "", content)
	if bt.FechaDate != "2026-12-10" {
		t.Fatalf("expected FechaDate 2026-12-10, got %q", bt.FechaDate)
	}
	if bt.CategoriaLabel != "MUIA" || !bt.IsMuia {
		t.Fatalf("expected MUIA category, got %q (IsMuia=%v)", bt.CategoriaLabel, bt.IsMuia)
	}
	if bt.Subcategoria != "NLP" {
		t.Fatalf("expected Subcategoria NLP, got %q", bt.Subcategoria)
	}
	if bt.Estado {
		t.Fatalf("expected Estado=false")
	}
	if !strings.Contains(content, `Tipo: "[[TAREAS.base]]"`) {
		t.Fatalf("missing Tipo in template:\n%s", content)
	}
	if !strings.Contains(content, "# Notas") || !strings.Contains(content, "# Subtareas") {
		t.Fatalf("missing headings in template:\n%s", content)
	}
}

func TestDaysUntilDateAndCountdown(t *testing.T) {
	today := "2026-12-04"

	cases := []struct {
		fecha     string
		wantDays  int
		wantOK    bool
		wantBadge string
	}{
		{"2026-12-02", -2, true, "vencida 2d"},
		{"2026-12-04", 0, true, "hoy"},
		{"2026-12-07", 3, true, "en 3d"},
		{"2026-12-11", 7, true, "en 7d"},
		{"2027-02-01", 59, true, "01-02-2027"},
		{"", 0, false, ""},
	}

	if got := NormalizeInputDateToISO("14-01-2027"); got != "2027-01-14" {
		t.Fatalf("NormalizeInputDateToISO(14-01-2027) = %q, want 2027-01-14", got)
	}
	if got := NormalizeInputDateToISO("2027-01-14"); got != "2027-01-14" {
		t.Fatalf("NormalizeInputDateToISO(2027-01-14) = %q, want 2027-01-14", got)
	}

	for _, tc := range cases {
		days, ok := DaysUntilDate(tc.fecha, today)
		if days != tc.wantDays || ok != tc.wantOK {
			t.Errorf("DaysUntilDate(%q, %q) = (%d, %v), want (%d, %v)", tc.fecha, today, days, ok, tc.wantDays, tc.wantOK)
		}
		gotBadge := FormatCountdown(tc.fecha, today)
		if gotBadge != tc.wantBadge {
			t.Errorf("FormatCountdown(%q, %q) = %q, want %q", tc.fecha, today, gotBadge, tc.wantBadge)
		}
	}
}

func TestIsUpcomingWithin7Days(t *testing.T) {
	today := "2026-12-04"
	if !IsUpcomingWithin7Days(BaseTask{FechaDate: "2026-12-02", Estado: false}, today) {
		t.Error("overdue open task should be upcoming")
	}
	if !IsUpcomingWithin7Days(BaseTask{FechaDate: "2026-12-04", Estado: false}, today) {
		t.Error("today open task should be upcoming")
	}
	if !IsUpcomingWithin7Days(BaseTask{FechaDate: "2026-12-11", Estado: false}, today) {
		t.Error("7-day open task should be upcoming")
	}
	if IsUpcomingWithin7Days(BaseTask{FechaDate: "2026-12-12", Estado: false}, today) {
		t.Error("8-day open task should NOT be upcoming")
	}
	if IsUpcomingWithin7Days(BaseTask{FechaDate: "2026-12-05", Estado: true}, today) {
		t.Error("completed task should NOT be upcoming")
	}
	if IsUpcomingWithin7Days(BaseTask{FechaDate: "", Estado: false}, today) {
		t.Error("undated task should NOT be upcoming")
	}
}

func TestSortBaseTasks(t *testing.T) {
	tasks := []BaseTask{
		{Name: "Sin fecha B", FechaDate: "", CategoriaLabel: "Personal"},
		{Name: "Sin fecha A", FechaDate: "", CategoriaLabel: "MUIA"},
		{Name: "Beta", FechaDate: "2026-12-10", CategoriaLabel: "MUIA"},
		{Name: "Alfa", FechaDate: "2026-12-10", CategoriaLabel: "MUIA"},
		{Name: "Coche", FechaDate: "2026-12-10", CategoriaLabel: "Casa"},
		{Name: "Urgente", FechaDate: "2026-12-05", CategoriaLabel: "Trabajo"},
	}

	SortBaseTasks(tasks)

	want := []string{"Urgente", "Coche", "Alfa", "Beta", "Sin fecha A", "Sin fecha B"}
	for i, w := range want {
		if tasks[i].Name != w {
			t.Fatalf("index %d: got %q, want %q (full order: %+v)", i, tasks[i].Name, w, tasks)
		}
	}
}

func TestLinkedSubtaskFormatAndParse(t *testing.T) {
	formatted := FormatLinkedSubtask("Presentación Metaheurística 3", "Hacer diapositivas")
	if formatted != "[[Presentación Metaheurística 3]] · Hacer diapositivas" {
		t.Fatalf("unexpected formatted: %q", formatted)
	}
	parent, sub, ok := ParseLinkedSubtask(formatted)
	if !ok || parent != "Presentación Metaheurística 3" || sub != "Hacer diapositivas" {
		t.Fatalf("ParseLinkedSubtask(%q) = (%q, %q, %v)", formatted, parent, sub, ok)
	}
	if _, _, ok := ParseLinkedSubtask("[[Presentación Metaheurística 3]]"); ok {
		t.Fatalf("plain wikilink should not parse as linked subtask")
	}
}
