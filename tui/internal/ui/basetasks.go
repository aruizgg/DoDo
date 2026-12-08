package ui

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/charmbracelet/bubbles/textarea"
	"github.com/charmbracelet/bubbles/textinput"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
	"github.com/obsidian-manager/tui/internal/github"
	"github.com/obsidian-manager/tui/internal/markdown"
)

const defaultBaseTasksDir = "Archivos/Tareas"

type baseTaskViewFilter int

const (
	btViewTodo baseTaskViewFilter = iota
	btViewNoMuia
	btViewAll
)

func (f baseTaskViewFilter) label() string {
	switch f {
	case btViewTodo:
		return "Por hacer"
	case btViewNoMuia:
		return "NO MUIA"
	default:
		return "Todas"
	}
}

type syncedBaseTaskMsg struct {
	task  markdown.BaseTask
	toast string
	err   error
}

type deletedBaseTaskMsg struct {
	path  string
	toast string
	err   error
}

func (m Model) sortedBaseTasks() []markdown.BaseTask {
	out := make([]markdown.BaseTask, 0, len(m.baseTasks))
	for _, bt := range m.baseTasks {
		out = append(out, bt)
	}
	markdown.SortBaseTasks(out)
	return out
}

func (m Model) baseTaskCategories() []string {
	seen := make(map[string]bool)
	cats := make([]string, 0)
	for _, bt := range m.baseTasks {
		if bt.CategoriaLabel != "" && !seen[bt.CategoriaLabel] {
			seen[bt.CategoriaLabel] = true
			cats = append(cats, bt.CategoriaLabel)
		}
	}
	sort.Slice(cats, func(i, j int) bool {
		return strings.ToLower(cats[i]) < strings.ToLower(cats[j])
	})
	return cats
}

func (m Model) filteredBaseTasks() []markdown.BaseTask {
	q := strings.ToLower(strings.TrimSpace(m.filterStr))
	all := m.sortedBaseTasks()
	out := make([]markdown.BaseTask, 0, len(all))
	for _, bt := range all {
		switch m.btViewFilter {
		case btViewTodo:
			if bt.Estado {
				continue
			}
		case btViewNoMuia:
			if bt.Estado || bt.IsMuia {
				continue
			}
		case btViewAll:
			if m.hideDone && bt.Estado {
				continue
			}
		}
		if m.btCatFilter != "" && !strings.EqualFold(bt.CategoriaLabel, m.btCatFilter) {
			continue
		}
		if q != "" {
			hay := strings.ToLower(bt.Name + " " + bt.CategoriaLabel + " " + bt.Subcategoria)
			if !strings.Contains(hay, q) {
				continue
			}
		}
		out = append(out, bt)
	}
	return out
}

func (m Model) upcomingBaseTasks(today string) []markdown.BaseTask {
	q := strings.ToLower(strings.TrimSpace(m.filterStr))
	all := m.sortedBaseTasks()
	out := make([]markdown.BaseTask, 0)
	for _, bt := range all {
		if !markdown.IsUpcomingWithin7Days(bt, today) {
			continue
		}
		if q != "" {
			hay := strings.ToLower(bt.Name + " " + bt.CategoriaLabel + " " + bt.Subcategoria)
			if !strings.Contains(hay, q) {
				continue
			}
		}
		out = append(out, bt)
	}
	return out
}

func (m Model) syncBaseTaskPatchCmd(filePath string, patch markdown.BaseTaskPatch, commitMsg, toast string) tea.Cmd {
	client := m.client
	existing, hasExisting := m.baseTasks[filePath]
	baseContent := existing.RawContent
	baseSHA := existing.SHA

	return func() tea.Msg {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()

		currentContent := baseContent
		currentSHA := baseSHA
		const maxAttempts = 4
		for attempt := 0; attempt < maxAttempts; attempt++ {
			if attempt > 0 || !hasExisting || currentSHA == "" {
				latest, err := client.FetchFile(ctx, filePath, "")
				if err != nil {
					return syncedBaseTaskMsg{err: err}
				}
				currentContent = latest.Content
				currentSHA = latest.SHA
			}

			nextContent := markdown.UpdateBaseTaskFrontmatter(currentContent, patch)
			newSHA, err := client.UpsertFile(ctx, filePath, nextContent, currentSHA, commitMsg)
			if err == nil {
				return syncedBaseTaskMsg{
					task:  markdown.ParseBaseTask(filePath, newSHA, nextContent),
					toast: toast,
				}
			}
			if errors.Is(err, github.ErrConflict) {
				continue
			}
			return syncedBaseTaskMsg{err: err}
		}
		return syncedBaseTaskMsg{err: fmt.Errorf("failed to sync %s after conflict retries", filePath)}
	}
}

func (m Model) createBaseTaskCmd(name, fecha, categoria, subcategoria string) tea.Cmd {
	client := m.client
	dir := m.baseTasksDir
	if dir == "" {
		dir = defaultBaseTasksDir
	}

	return func() tea.Msg {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()

		cleanName := sanitizeBaseTaskName(name)
		filePath := dir + "/" + cleanName + ".md"
		content := markdown.CreateBaseTaskContent(fecha, categoria, subcategoria)

		newSHA, err := client.UpsertFile(ctx, filePath, content, "", fmt.Sprintf("todo(Tareas): create %s", cleanName))
		if err != nil {
			return syncedBaseTaskMsg{err: err}
		}
		return syncedBaseTaskMsg{
			task:  markdown.ParseBaseTask(filePath, newSHA, content),
			toast: "✓ Creada " + cleanName,
		}
	}
}

func (m Model) syncBaseTaskSubtaskOpsCmd(filePath, baseContent, baseSHA string, ops []markdown.Op, commitMsg, toast string) tea.Cmd {
	client := m.client
	opsCopy := append([]markdown.Op(nil), ops...)

	return func() tea.Msg {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()

		file, err := client.SyncFileOps(ctx, filePath, baseContent, baseSHA, opsCopy, commitMsg, "")
		if err != nil {
			return syncedBaseTaskMsg{err: err}
		}
		return syncedBaseTaskMsg{
			task:  markdown.ParseBaseTask(filePath, file.SHA, file.Content),
			toast: toast,
		}
	}
}

func sanitizeBaseTaskName(name string) string {
	s := strings.TrimSpace(name)
	if strings.HasSuffix(strings.ToLower(s), ".md") {
		s = s[:len(s)-3]
	}
	replacer := strings.NewReplacer("/", "-", "\\", "-", ":", "-", "*", "", "?", "", "\"", "", "<", "", ">", "", "|", "")
	return strings.TrimSpace(replacer.Replace(s))
}

func (m *Model) toggleBaseTaskEstado(bt markdown.BaseTask) tea.Cmd {
	return m.setBaseTaskEstado(bt, !bt.Estado)
}

func (m *Model) setBaseTaskEstado(bt markdown.BaseTask, nextEstado bool) tea.Cmd {
	patch := markdown.BaseTaskPatch{Estado: &nextEstado}

	// Optimistic local update
	updatedContent := markdown.UpdateBaseTaskFrontmatter(bt.RawContent, patch)
	m.baseTasks[bt.Path] = markdown.ParseBaseTask(bt.Path, bt.SHA, updatedContent)
	m.clampCursor()

	if m.client == nil {
		return nil
	}
	m.syncing = true
	m.statusErr = ""
	m.statusInfo = "Sincronizando tarea..."
	toast := fmt.Sprintf("✓ %s completada", bt.Name)
	if !nextEstado {
		toast = fmt.Sprintf("↺ %s reabierta", bt.Name)
	}
	return m.syncBaseTaskPatchCmd(bt.Path, patch, fmt.Sprintf("todo(Tareas): toggle %s", bt.Name), toast)
}

func (m *Model) deleteBaseTask(bt markdown.BaseTask) tea.Cmd {
	delete(m.baseTasks, bt.Path)
	m.clampCursor()

	if m.client == nil {
		return nil
	}
	m.syncing = true
	m.statusErr = ""
	m.statusInfo = "Eliminando " + bt.Name + ".md..."

	client := m.client
	filePath := bt.Path
	sha := bt.SHA
	name := bt.Name
	return func() tea.Msg {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		currentSHA := sha
		for attempt := 0; attempt < 4; attempt++ {
			if attempt > 0 || currentSHA == "" {
				latest, err := client.FetchFile(ctx, filePath, "")
				if errors.Is(err, github.ErrNotFound) {
					return deletedBaseTaskMsg{path: filePath, toast: "✓ Eliminada " + name}
				}
				if err != nil {
					return deletedBaseTaskMsg{path: filePath, err: err}
				}
				currentSHA = latest.SHA
			}
			err := client.DeleteFile(ctx, filePath, currentSHA, fmt.Sprintf("todo(Tareas): delete %s", name))
			if err == nil {
				return deletedBaseTaskMsg{path: filePath, toast: "✓ Eliminada " + name}
			}
			if errors.Is(err, github.ErrConflict) {
				continue
			}
			return deletedBaseTaskMsg{path: filePath, err: err}
		}
		return deletedBaseTaskMsg{path: filePath, err: fmt.Errorf("no se pudo eliminar %s", name)}
	}
}

func (m *Model) openAddBaseTaskWizard() tea.Cmd {
	fields := []struct {
		placeholder string
		value       string
	}{
		{"Nombre de la tarea...", ""},
		{"DD-MM-YYYY (opcional)", ""},
		{"[[MUIA.base]] o categoría...", ""},
		{"Subcategoría (opcional)", ""},
	}
	inputs := make([]textinput.Model, len(fields))
	for i, f := range fields {
		ti := textinput.New()
		ti.Placeholder = f.placeholder
		ti.SetValue(f.value)
		ti.CharLimit = 160
		ti.Width = 48
		inputs[i] = ti
	}
	inputs[0].Focus()
	m.btInputs = inputs
	m.btFocus = 0
	m.btFormErr = ""
	m.btEditPath = ""
	m.mode = modeAddBaseTask
	return textinput.Blink
}

func (m *Model) openEditBaseTaskModal(bt markdown.BaseTask) tea.Cmd {
	displayFecha := markdown.FormatDateDMY(bt.FechaDate)
	if displayFecha == "" {
		displayFecha = bt.Fecha
	}
	fields := []struct {
		placeholder string
		value       string
	}{
		{"DD-MM-YYYY (opcional)", displayFecha},
		{"[[MUIA.base]] o categoría...", bt.CategoriaRaw},
		{"Subcategoría (opcional)", bt.Subcategoria},
	}
	inputs := make([]textinput.Model, len(fields))
	for i, f := range fields {
		ti := textinput.New()
		ti.Placeholder = f.placeholder
		ti.SetValue(f.value)
		ti.CursorEnd()
		ti.CharLimit = 160
		ti.Width = 48
		inputs[i] = ti
	}
	inputs[0].Focus()
	m.btInputs = inputs
	m.btFocus = 0
	m.btFormErr = ""
	m.btEditPath = bt.Path
	m.mode = modeEditBaseTask
	return textinput.Blink
}

func (m Model) updateBaseTaskForm(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	isAdd := m.mode == modeAddBaseTask
	returnMode := modeList
	if !isAdd && m.detailPath != "" && m.detailPath == m.btEditPath {
		returnMode = modeBaseTaskDetail
	}

	switch msg.String() {
	case "esc":
		for i := range m.btInputs {
			m.btInputs[i].Blur()
		}
		m.btFormErr = ""
		m.mode = returnMode
		return m, nil
	case "tab", "down":
		m.btInputs[m.btFocus].Blur()
		m.btFocus = (m.btFocus + 1) % len(m.btInputs)
		m.btInputs[m.btFocus].Focus()
		return m, textinput.Blink
	case "shift+tab", "up":
		m.btInputs[m.btFocus].Blur()
		m.btFocus = (m.btFocus - 1 + len(m.btInputs)) % len(m.btInputs)
		m.btInputs[m.btFocus].Focus()
		return m, textinput.Blink
	case "ctrl+s":
		return m.commitBaseTaskForm(isAdd, returnMode)
	case "enter":
		if m.btFocus < len(m.btInputs)-1 {
			m.btInputs[m.btFocus].Blur()
			m.btFocus++
			m.btInputs[m.btFocus].Focus()
			return m, textinput.Blink
		}
		return m.commitBaseTaskForm(isAdd, returnMode)
	}

	var cmd tea.Cmd
	m.btInputs[m.btFocus], cmd = m.btInputs[m.btFocus].Update(msg)
	return m, cmd
}

func (m Model) commitBaseTaskForm(isAdd bool, returnMode viewMode) (tea.Model, tea.Cmd) {
	if isAdd {
		name := sanitizeBaseTaskName(m.btInputs[0].Value())
		if name == "" {
			m.btFormErr = "El nombre no puede estar vacío."
			return m, nil
		}
		fecha := markdown.NormalizeInputDateToISO(m.btInputs[1].Value())
		categoria := strings.TrimSpace(m.btInputs[2].Value())
		subcategoria := strings.TrimSpace(m.btInputs[3].Value())
		for i := range m.btInputs {
			m.btInputs[i].Blur()
		}
		m.btFormErr = ""
		m.mode = modeList
		if m.client == nil {
			return m, nil
		}
		m.syncing = true
		m.statusErr = ""
		m.statusInfo = "Creando " + name + ".md..."
		return m, m.createBaseTaskCmd(name, fecha, categoria, subcategoria)
	}

	// Edit existing BaseTask frontmatter
	bt, ok := m.baseTasks[m.btEditPath]
	if !ok {
		m.mode = returnMode
		return m, nil
	}
	fecha := markdown.NormalizeInputDateToISO(m.btInputs[0].Value())
	categoria := strings.TrimSpace(m.btInputs[1].Value())
	subcategoria := strings.TrimSpace(m.btInputs[2].Value())
	patch := markdown.BaseTaskPatch{
		Fecha:        &fecha,
		Categoria:    &categoria,
		Subcategoria: &subcategoria,
	}

	for i := range m.btInputs {
		m.btInputs[i].Blur()
	}
	m.btFormErr = ""
	m.mode = returnMode

	// Optimistic update
	updatedContent := markdown.UpdateBaseTaskFrontmatter(bt.RawContent, patch)
	m.baseTasks[bt.Path] = markdown.ParseBaseTask(bt.Path, bt.SHA, updatedContent)
	m.clampCursor()

	if m.client == nil {
		return m, nil
	}
	m.syncing = true
	m.statusErr = ""
	m.statusInfo = "Guardando " + bt.Name + "..."
	return m, m.syncBaseTaskPatchCmd(bt.Path, patch, fmt.Sprintf("todo(Tareas): edit %s", bt.Name), "✓ Actualizada "+bt.Name)
}

func (m Model) updateBaseTaskDetail(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	bt, ok := m.baseTasks[m.detailPath]
	if !ok {
		m.mode = modeList
		m.detailPath = ""
		return m, nil
	}
	if m.detailCursor >= len(bt.Subtasks) && len(bt.Subtasks) > 0 {
		m.detailCursor = len(bt.Subtasks) - 1
	}
	if m.detailCursor < 0 {
		m.detailCursor = 0
	}

	switch msg.String() {
	case "esc", "z", "q":
		m.mode = modeList
		m.detailPath = ""
		return m, nil
	case "j", "down":
		if m.detailCursor < len(bt.Subtasks)-1 {
			m.detailCursor++
		}
	case "k", "up":
		if m.detailCursor > 0 {
			m.detailCursor--
		}
	case "g":
		m.detailCursor = 0
	case "G":
		if len(bt.Subtasks) > 0 {
			m.detailCursor = len(bt.Subtasks) - 1
		}
	case " ", "enter":
		if len(bt.Subtasks) > 0 && m.detailCursor < len(bt.Subtasks) {
			sub := bt.Subtasks[m.detailCursor]
			nextDone := !sub.Done
			btCmd := m.setBaseSubtaskDone(bt, sub, nextDone)
			if todoCmd := m.syncLinkedSubtaskInTodo(bt.Name, sub.Text, nextDone); todoCmd != nil {
				return m, tea.Batch(btCmd, todoCmd)
			}
			return m, btCmd
		}
	case "d":
		if len(bt.Subtasks) > 0 && m.detailCursor < len(bt.Subtasks) {
			sub := bt.Subtasks[m.detailCursor]
			op := markdown.Op{
				Kind:   markdown.OpDelete,
				Target: sub.Ref(),
			}
			origRaw := bt.RawContent
			origSHA := bt.SHA
			doc := markdown.Parse(origRaw)
			doc.ApplyOps([]markdown.Op{op})
			nextRaw := doc.Serialize()
			updated := markdown.ParseBaseTask(bt.Path, origSHA, nextRaw)
			m.baseTasks[bt.Path] = updated
			if m.detailCursor >= len(updated.Subtasks) && len(updated.Subtasks) > 0 {
				m.detailCursor = len(updated.Subtasks) - 1
			}
			if m.client != nil {
				m.syncing = true
				m.statusErr = ""
				m.statusInfo = "Eliminando subtarea..."
				return m, m.syncBaseTaskSubtaskOpsCmd(bt.Path, origRaw, origSHA, []markdown.Op{op}, fmt.Sprintf("todo(Tareas): delete subtask in %s", bt.Name), "✓ Subtarea eliminada")
			}
		}
	case "s":
		m.input.SetValue("")
		m.input.Placeholder = "Nueva subtarea en # Subtareas..."
		m.input.Focus()
		m.mode = modeAddBaseSubtask
		return m, textinput.Blink
	case "x":
		return m, m.toggleBaseTaskEstado(bt)
	case "t":
		if len(bt.Subtasks) > 0 && m.detailCursor < len(bt.Subtasks) {
			return m, m.sendBaseSubtaskToToday(bt, bt.Subtasks[m.detailCursor])
		}
		return m, m.sendBaseTaskToToday(bt)
	case "T":
		return m, m.sendBaseTaskToToday(bt)
	case "n":
		ta := textarea.New()
		ta.SetValue(bt.NotesBody)
		w := 76
		if m.width > 12 {
			w = m.width - 8
			if w > 96 {
				w = 96
			}
		}
		ta.SetWidth(w)
		ta.SetHeight(10)
		ta.Placeholder = "Escribe tus notas aquí..."
		ta.Focus()
		m.notesArea = ta
		m.mode = modeEditBaseNotes
		return m, textarea.Blink
	case "e":
		return m, m.openEditBaseTaskModal(bt)
	}
	return m, nil
}

func (m Model) syncBaseTaskNotesCmd(filePath, newNotes, commitMsg, toast string) tea.Cmd {
	client := m.client
	existing := m.baseTasks[filePath]
	baseContent := existing.RawContent
	baseSHA := existing.SHA

	return func() tea.Msg {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()

		currentContent := baseContent
		currentSHA := baseSHA
		const maxAttempts = 4
		for attempt := 0; attempt < maxAttempts; attempt++ {
			if attempt > 0 || currentSHA == "" {
				latest, err := client.FetchFile(ctx, filePath, "")
				if err != nil {
					return syncedBaseTaskMsg{err: err}
				}
				currentContent = latest.Content
				currentSHA = latest.SHA
			}
			nextContent := markdown.UpdateBaseTaskNotes(currentContent, newNotes)
			newSHA, err := client.UpsertFile(ctx, filePath, nextContent, currentSHA, commitMsg)
			if err == nil {
				return syncedBaseTaskMsg{
					task:  markdown.ParseBaseTask(filePath, newSHA, nextContent),
					toast: toast,
				}
			}
			if errors.Is(err, github.ErrConflict) {
				continue
			}
			return syncedBaseTaskMsg{err: err}
		}
		return syncedBaseTaskMsg{err: fmt.Errorf("failed to save notes for %s", filePath)}
	}
}

func (m Model) updateEditBaseNotes(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "esc":
		m.notesArea.Blur()
		m.mode = modeBaseTaskDetail
		return m, nil
	case "ctrl+s":
		val := m.notesArea.Value()
		m.notesArea.Blur()
		m.mode = modeBaseTaskDetail
		bt, ok := m.baseTasks[m.detailPath]
		if !ok {
			m.mode = modeList
			return m, nil
		}
		nextRaw := markdown.UpdateBaseTaskNotes(bt.RawContent, val)
		m.baseTasks[bt.Path] = markdown.ParseBaseTask(bt.Path, bt.SHA, nextRaw)
		if m.client != nil {
			m.syncing = true
			m.statusErr = ""
			m.statusInfo = "Guardando notas..."
			return m, m.syncBaseTaskNotesCmd(bt.Path, val, fmt.Sprintf("todo(Tareas): edit notes in %s", bt.Name), "✓ Notas guardadas")
		}
		return m, nil
	}
	var cmd tea.Cmd
	m.notesArea, cmd = m.notesArea.Update(msg)
	return m, cmd
}

func (m Model) updateAddBaseSubtask(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "esc":
		m.input.Blur()
		m.mode = modeBaseTaskDetail
		return m, nil
	case "enter":
		val := strings.TrimSpace(m.input.Value())
		m.input.Blur()
		m.mode = modeBaseTaskDetail
		if val == "" {
			return m, nil
		}
		bt, ok := m.baseTasks[m.detailPath]
		if !ok {
			m.mode = modeList
			return m, nil
		}
		op := markdown.Op{
			Kind:    markdown.OpAdd,
			Target:  markdown.TaskRef{Section: "Subtareas"},
			NewText: val,
		}
		// Optimistic update (capture pre-optimistic base for sync!)
		origRaw := bt.RawContent
		origSHA := bt.SHA
		doc := markdown.Parse(origRaw)
		doc.ApplyOps([]markdown.Op{op})
		nextRaw := doc.Serialize()
		updated := markdown.ParseBaseTask(bt.Path, origSHA, nextRaw)
		m.baseTasks[bt.Path] = updated
		if len(updated.Subtasks) > 0 {
			m.detailCursor = len(updated.Subtasks) - 1
		}

		if m.client != nil {
			m.syncing = true
			m.statusErr = ""
			m.statusInfo = "Añadiendo subtarea..."
			return m, m.syncBaseTaskSubtaskOpsCmd(bt.Path, origRaw, origSHA, []markdown.Op{op}, fmt.Sprintf("todo(Tareas): add subtask to %s", bt.Name), "✓ Subtarea añadida")
		}
		return m, nil
	}
	var cmd tea.Cmd
	m.input, cmd = m.input.Update(msg)
	return m, cmd
}

func (m *Model) setBaseSubtaskDone(bt markdown.BaseTask, sub markdown.TaskItem, nextDone bool) tea.Cmd {
	op := markdown.Op{
		Kind:   markdown.OpToggle,
		Target: sub.Ref(),
		Done:   nextDone,
	}
	origRaw := bt.RawContent
	origSHA := bt.SHA
	doc := markdown.Parse(origRaw)
	doc.ApplyOps([]markdown.Op{op})
	nextRaw := doc.Serialize()
	m.baseTasks[bt.Path] = markdown.ParseBaseTask(bt.Path, origSHA, nextRaw)

	if m.client == nil {
		return nil
	}
	m.syncing = true
	m.statusErr = ""
	m.statusInfo = "Guardando subtarea..."
	toast := "✓ Subtarea actualizada"
	if nextDone {
		toast = fmt.Sprintf("✓ Subtarea de %s completada", bt.Name)
	}
	return m.syncBaseTaskSubtaskOpsCmd(bt.Path, origRaw, origSHA, []markdown.Op{op}, fmt.Sprintf("todo(Tareas): toggle subtask in %s", bt.Name), toast)
}

func (m Model) findLinkedBaseSubtask(taskText string) (*markdown.BaseTask, *markdown.TaskItem) {
	parentName, subText, ok := markdown.ParseLinkedSubtask(taskText)
	if !ok {
		return nil, nil
	}
	for _, bt := range m.baseTasks {
		if !strings.EqualFold(bt.Name, parentName) {
			continue
		}
		cpBT := bt
		for _, sub := range bt.Subtasks {
			if strings.EqualFold(strings.TrimSpace(sub.Text), subText) {
				cpSub := sub
				return &cpBT, &cpSub
			}
		}
		return &cpBT, nil
	}
	return nil, nil
}

func (m *Model) syncLinkedSubtaskInTodo(baseTaskName, subtaskText string, nextDone bool) tea.Cmd {
	if m.docs[docTodo] == nil || m.docs[docTodo].doc == nil {
		return nil
	}
	for _, item := range m.docs[docTodo].doc.Tasks() {
		pName, sText, ok := markdown.ParseLinkedSubtask(item.Text)
		if !ok {
			continue
		}
		if strings.EqualFold(pName, baseTaskName) && strings.EqualFold(sText, strings.TrimSpace(subtaskText)) && item.Done != nextDone {
			return m.queueOp(docTodo, markdown.Op{
				Kind:   markdown.OpToggle,
				Target: item.Ref(),
				Done:   nextDone,
			}, "", "")
		}
	}
	return nil
}

func (m *Model) sendBaseSubtaskToToday(bt markdown.BaseTask, sub markdown.TaskItem) tea.Cmd {
	hoySec := "Hoy"
	for _, sec := range m.docs[docTodo].doc.Sections() {
		if !markdown.IsProximamenteSection(sec) {
			hoySec = sec
			break
		}
	}

	formatted := markdown.FormatLinkedSubtask(bt.Name, sub.Text)
	for _, existing := range m.docs[docTodo].doc.Tasks() {
		if !strings.EqualFold(existing.Section, hoySec) {
			continue
		}
		if pName, sText, ok := markdown.ParseLinkedSubtask(existing.Text); ok &&
			strings.EqualFold(pName, bt.Name) &&
			strings.EqualFold(sText, strings.TrimSpace(sub.Text)) {
			m.statusInfo = fmt.Sprintf("Ya está en %s: %s", hoySec, sub.Text)
			return nil
		}
	}

	toast := fmt.Sprintf("→ subtarea %q añadida a %s", sub.Text, hoySec)
	return m.queueOp(docTodo, markdown.Op{
		Kind:    markdown.OpAdd,
		Target:  markdown.TaskRef{Section: hoySec},
		NewText: formatted,
		Done:    sub.Done,
	}, "", toast)
}

func (m Model) findLinkedBaseTask(taskText string) *markdown.BaseTask {
	clean := strings.TrimSpace(markdown.CleanTaskTitle(taskText))
	// Strip optional Obsidian wikilink [[Name]] or [[Name|Alias]]
	if strings.HasPrefix(clean, "[[") && strings.HasSuffix(clean, "]]") {
		inner := clean[2 : len(clean)-2]
		if idx := strings.Index(inner, "|"); idx >= 0 {
			inner = inner[:idx]
		}
		clean = strings.TrimSpace(inner)
	}
	if clean == "" {
		return nil
	}
	for _, bt := range m.baseTasks {
		if strings.EqualFold(bt.Name, clean) {
			cp := bt
			return &cp
		}
	}
	return nil
}

func (m *Model) sendBaseTaskToToday(bt markdown.BaseTask) tea.Cmd {
	hoySec := "Hoy"
	for _, sec := range m.docs[docTodo].doc.Sections() {
		if !markdown.IsProximamenteSection(sec) {
			hoySec = sec
			break
		}
	}

	// Avoid duplicating if an identical task already exists in Hoy
	wantName := strings.ToLower(strings.TrimSpace(bt.Name))
	for _, existing := range m.docs[docTodo].doc.Tasks() {
		if strings.EqualFold(existing.Section, hoySec) &&
			strings.ToLower(strings.TrimSpace(markdown.CleanTaskTitle(existing.Text))) == wantName {
			m.statusInfo = fmt.Sprintf("Ya está en %s: %s", hoySec, bt.Name)
			return nil
		}
	}

	toast := fmt.Sprintf("→ %q añadida a %s", bt.Name, hoySec)
	return m.queueOp(docTodo, markdown.Op{
		Kind:    markdown.OpAdd,
		Target:  markdown.TaskRef{Section: hoySec},
		NewText: bt.Name,
		Done:    false,
	}, "", toast)
}

type baseTaskColWidths struct {
	name int
	date int
	cat  int
	sub  int
	cnt  int
}

func computeBaseTaskCols(termWidth int) baseTaskColWidths {
	w := termWidth
	if w <= 0 {
		w = 104
	}
	cols := baseTaskColWidths{
		name: 30,
		date: 12,
		cat:  14,
		sub:  20,
		cnt:  7,
	}
	// Prefix "  [ ] " is 6 + 4 gaps of 2 spaces = 14
	fixed := 14 + cols.date + cols.cat + cols.cnt
	avail := w - fixed - 2
	if avail < 28 {
		cols.name = 18
		cols.sub = 10
		return cols
	}
	cols.name = (avail * 60) / 100
	cols.sub = avail - cols.name
	if cols.name > 42 {
		cols.name = 42
	}
	if cols.sub > 28 {
		cols.sub = 28
	}
	return cols
}

func padCell(s string, width int) string {
	if width <= 0 {
		return ""
	}
	runes := []rune(s)
	if len(runes) > width {
		if width <= 1 {
			return string(runes[:width])
		}
		return string(runes[:width-1]) + "…"
	}
	if len(runes) < width {
		return s + strings.Repeat(" ", width-len(runes))
	}
	return s
}

func renderBaseTaskTableHeader(termWidth int) string {
	cols := computeBaseTaskCols(termWidth)
	hdr := "      " +
		padCell("TAREA", cols.name) + "  " +
		padCell("FECHA", cols.date) + "  " +
		padCell("CATEGORÍA", cols.cat) + "  " +
		padCell("SUBCATEGORÍA", cols.sub) + "  " +
		padCell("SUB", cols.cnt)
	sep := "      " +
		strings.Repeat("─", cols.name) + "  " +
		strings.Repeat("─", cols.date) + "  " +
		strings.Repeat("─", cols.cat) + "  " +
		strings.Repeat("─", cols.sub) + "  " +
		strings.Repeat("─", cols.cnt)
	return mutedStyle.Render(hdr) + "\n" + lipgloss.NewStyle().Foreground(colorBorder).Render(sep)
}

func renderBaseTaskTableRow(bt markdown.BaseTask, today string, termWidth int, selected bool) string {
	cols := computeBaseTaskCols(termWidth)

	dateStr := "—"
	dateCol := colorMuted
	dateBold := false
	if bt.FechaDate != "" {
		dateStr = markdown.FormatCountdown(bt.FechaDate, today)
		days, ok := markdown.DaysUntilDate(bt.FechaDate, today)
		dateCol = colorAccent
		if !bt.Estado && ok {
			if days < 0 {
				dateCol = colorRed
				dateBold = true
			} else if days == 0 {
				dateCol = colorYellow
				dateBold = true
			} else if days <= 7 {
				dateCol = colorCyan
			}
		} else if bt.Estado {
			dateCol = colorMuted
		}
	}

	catStr := "—"
	catCol := colorMuted
	if bt.CategoriaLabel != "" {
		catStr = "[" + bt.CategoriaLabel + "]"
		if !bt.Estado {
			if bt.IsMuia {
				catCol = colorPurple
			} else {
				catCol = colorAccent
			}
		}
	}

	subStr := "—"
	if bt.Subcategoria != "" {
		subStr = bt.Subcategoria
	}

	cntStr := "—"
	cntCol := colorMuted
	if len(bt.Subtasks) > 0 {
		done := 0
		for _, s := range bt.Subtasks {
			if s.Done {
				done++
			}
		}
		cntStr = fmt.Sprintf("[%d/%d]", done, len(bt.Subtasks))
		if !bt.Estado {
			cntCol = colorCyan
		}
	}

	nameCell := padCell(bt.Name, cols.name)
	dateCell := padCell(dateStr, cols.date)
	catCell := padCell(catStr, cols.cat)
	subCell := padCell(subStr, cols.sub)
	cntCell := padCell(cntStr, cols.cnt)

	if selected {
		boxPlain := "[ ]"
		if bt.Estado {
			boxPlain = "[✓]"
		}
		line := fmt.Sprintf("▶ %s %s  %s  %s  %s  %s", boxPlain, nameCell, dateCell, catCell, subCell, cntCell)
		return selectedStyle.Render(line)
	}

	box := checkOpenStyle.Render("[ ]")
	nameStyled := normalStyle.Render(nameCell)
	if bt.Estado {
		box = checkDoneStyle.Render("[✓]")
		nameStyled = doneStyle.Render(nameCell)
	}
	dateSt := lipgloss.NewStyle().Foreground(dateCol)
	if dateBold {
		dateSt = dateSt.Bold(true)
	}
	return fmt.Sprintf("  %s %s  %s  %s  %s  %s",
		box,
		nameStyled,
		dateSt.Render(dateCell),
		lipgloss.NewStyle().Foreground(catCol).Render(catCell),
		mutedStyle.Render(subCell),
		lipgloss.NewStyle().Foreground(cntCol).Render(cntCell),
	)
}

func formatBaseTaskBadges(bt markdown.BaseTask, today string) string {
	var badges []string
	if bt.FechaDate != "" {
		cd := markdown.FormatCountdown(bt.FechaDate, today)
		days, ok := markdown.DaysUntilDate(bt.FechaDate, today)
		col := colorAccent
		if !bt.Estado && ok {
			if days < 0 {
				col = colorRed
			} else if days == 0 {
				col = colorYellow
			} else if days <= 7 {
				col = colorCyan
			}
		} else if bt.Estado {
			col = colorMuted
		}
		st := lipgloss.NewStyle().Foreground(col)
		if !bt.Estado && ok && days <= 0 {
			st = st.Bold(true)
		}
		badges = append(badges, st.Render(cd))
	} else {
		badges = append(badges, mutedStyle.Render("sin fecha"))
	}

	if bt.CategoriaLabel != "" {
		col := colorPurple
		if !bt.IsMuia {
			col = colorAccent
		}
		if bt.Estado {
			col = colorMuted
		}
		badges = append(badges, lipgloss.NewStyle().Foreground(col).Render("["+bt.CategoriaLabel+"]"))
	}
	if bt.Subcategoria != "" {
		badges = append(badges, mutedStyle.Render(bt.Subcategoria))
	}
	if len(bt.Subtasks) > 0 {
		done := 0
		for _, s := range bt.Subtasks {
			if s.Done {
				done++
			}
		}
		badges = append(badges, lipgloss.NewStyle().Foreground(colorCyan).Render(fmt.Sprintf("[%d/%d]", done, len(bt.Subtasks))))
	}
	return strings.Join(badges, " ")
}

func formatBaseTaskRowPlain(bt markdown.BaseTask, today string) string {
	parts := []string{bt.Name}
	if bt.FechaDate != "" {
		parts = append(parts, markdown.FormatCountdown(bt.FechaDate, today))
	}
	if bt.CategoriaLabel != "" {
		parts = append(parts, "["+bt.CategoriaLabel+"]")
	}
	if bt.Subcategoria != "" {
		parts = append(parts, bt.Subcategoria)
	}
	if len(bt.Subtasks) > 0 {
		done := 0
		for _, s := range bt.Subtasks {
			if s.Done {
				done++
			}
		}
		parts = append(parts, fmt.Sprintf("[%d/%d]", done, len(bt.Subtasks)))
	}
	return strings.Join(parts, "  ")
}

func (m Model) viewBaseTaskForm() string {
	isAdd := m.mode == modeAddBaseTask
	var b strings.Builder
	var labels []string
	if isAdd {
		b.WriteString(titleStyle.Render("❯ Nueva tarea (Archivos/Tareas/*.md)") + "\n\n")
		labels = []string{"Nombre      ", "Fecha       ", "Categoría   ", "Subcategoría"}
	} else {
		name := ""
		if bt, ok := m.baseTasks[m.btEditPath]; ok {
			name = bt.Name
		}
		b.WriteString(titleStyle.Render("❯ Editar tarea: "+name) + "\n\n")
		labels = []string{"Fecha       ", "Categoría   ", "Subcategoría"}
	}

	for i, inp := range m.btInputs {
		cursor := "  "
		if i == m.btFocus {
			cursor = lipgloss.NewStyle().Foreground(colorAccent).Bold(true).Render("▶ ")
		}
		b.WriteString(fmt.Sprintf("%s%s %s\n", cursor, lipgloss.NewStyle().Foreground(colorSubtle).Render(labels[i]+":"), inp.View()))
	}
	if m.btFormErr != "" {
		b.WriteString("\n" + errStyle.Render("✗ "+m.btFormErr) + "\n")
	}
	b.WriteString("\n" + mutedStyle.Render("Tab/↑↓ cambiar campo · Enter siguiente/guardar · Ctrl+S guardar · Esc cancelar"))
	return boxStyle.Render(b.String())
}

func (m Model) viewBaseTaskDetail() string {
	bt, ok := m.baseTasks[m.detailPath]
	if !ok {
		return "\n  " + mutedStyle.Render("Tarea no encontrada. Pulsa Esc para volver.") + "\n"
	}

	today := markdown.TodayISO()
	var b strings.Builder

	box := checkOpenStyle.Render("[ ]")
	if bt.Estado {
		box = checkDoneStyle.Render("[✓]")
	}
	b.WriteString(titleStyle.Render("❯ TAREA: ") + box + " " + lipgloss.NewStyle().Bold(true).Foreground(colorText).Render(bt.Name) + "\n")
	b.WriteString("  " + formatBaseTaskBadges(bt, today) + "\n")
	b.WriteString(mutedStyle.Render(strings.Repeat("─", 72)) + "\n\n")

	// # NOTAS
	b.WriteString(lipgloss.NewStyle().Bold(true).Foreground(colorCyan).Render("# NOTAS") + "\n")
	if m.mode == modeEditBaseNotes {
		b.WriteString(boxStyle.Render(m.notesArea.View()+"\n\n"+mutedStyle.Render("Ctrl+S guardar notas · Esc cancelar")) + "\n")
	} else if strings.TrimSpace(bt.NotesBody) == "" {
		b.WriteString("  " + mutedStyle.Render("— sin notas — pulsa 'n' para editar") + "\n")
	} else {
		noteLines := strings.Split(bt.NotesBody, "\n")
		maxNoteLines := 14
		if len(noteLines) > maxNoteLines {
			for _, nl := range noteLines[:maxNoteLines] {
				b.WriteString("  " + normalStyle.Render(nl) + "\n")
			}
			b.WriteString("  " + mutedStyle.Render(fmt.Sprintf("… (+%d líneas más)", len(noteLines)-maxNoteLines)) + "\n")
		} else {
			for _, nl := range noteLines {
				b.WriteString("  " + normalStyle.Render(nl) + "\n")
			}
		}
	}

	// # SUBTAREAS
	b.WriteString("\n" + lipgloss.NewStyle().Bold(true).Foreground(colorPurple).Render("# SUBTAREAS") + "\n")
	if len(bt.Subtasks) == 0 {
		b.WriteString("  " + mutedStyle.Render("— sin subtareas — pulsa 's' para añadir") + "\n")
	} else {
		for i, sub := range bt.Subtasks {
			indentSpaces := len(strings.ReplaceAll(sub.Indent, "\t", "  "))
			subBox := checkOpenStyle.Render("[ ]")
			txt := normalStyle.Render(sub.Text)
			if sub.Done {
				subBox = checkDoneStyle.Render("[✓]")
				txt = doneStyle.Render(sub.Text)
			}
			if i == m.detailCursor {
				raw := fmt.Sprintf("▶ %s%s %s", strings.Repeat(" ", indentSpaces), subBox, sub.Text)
				b.WriteString(selectedStyle.Render(raw) + "\n")
			} else {
				b.WriteString(fmt.Sprintf("  %s%s %s\n", strings.Repeat(" ", indentSpaces), subBox, txt))
			}
		}
	}

	if m.mode == modeAddBaseSubtask {
		b.WriteString("\n" + titleStyle.Render("❯ Nueva subtarea: ") + m.input.View() + "\n")
	} else if m.mode == modeEditBaseTask {
		b.WriteString("\n" + m.viewBaseTaskForm() + "\n")
	}

	b.WriteString("\n")
	if m.statusErr != "" {
		b.WriteString(errStyle.Render("✗ "+m.statusErr) + "\n")
	} else if m.syncing {
		b.WriteString(lipgloss.NewStyle().Foreground(colorYellow).Render("↻ "+m.statusInfo) + "\n")
	} else if !m.lastSynced.IsZero() {
		b.WriteString(okStyle.Render("● "+m.statusInfo+" "+m.lastSynced.Format("15:04:05")) + "\n")
	}

	if len(bt.Subtasks) > 0 {
		b.WriteString(mutedStyle.Render("j/k subtareas · space marcar · t sub→Hoy · T tarea→Hoy · s +sub · d borrar sub · n nota · x estado · e props · esc volver"))
	} else {
		b.WriteString(mutedStyle.Render("s +sub · n editar nota · x marcar · t →Hoy · e props · esc volver"))
	}
	return "\n" + b.String() + "\n"
}
