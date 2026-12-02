package ui

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/charmbracelet/bubbles/textinput"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
	"github.com/obsidian-manager/tui/internal/config"
	"github.com/obsidian-manager/tui/internal/github"
	"github.com/obsidian-manager/tui/internal/markdown"
)

type viewMode int

const (
	modeList viewMode = iota
	modeAdd
	modeEdit
	modeFilter
	modeConfirmDelete
	modeSetup
)

type fetchedMsg struct {
	file   github.RemoteFile
	silent bool
	err    error
}

type autoSyncTickMsg time.Time

const autoSyncInterval = 5 * time.Second

type syncedMsg struct {
	file    github.RemoteFile
	applied int
	err     error
}

// Model is the Bubble Tea application state.
type Model struct {
	cfg    config.Config
	client *github.Client

	mode   viewMode
	width  int
	height int

	// Document & sync state
	doc         *markdown.Document
	rawContent  string
	sha         string
	etag        string
	pendingOps  []markdown.Op
	inFlightOps int
	syncing     bool
	bgPolling   bool
	lastSynced  time.Time
	statusErr   string
	statusInfo  string

	// List navigation state
	cursor    int
	hideDone  bool
	filterStr string

	// Inputs for add/edit/filter
	input      textinput.Model
	addSection string
	editTarget markdown.TaskRef

	// Setup wizard inputs
	setupInputs []textinput.Model
	setupFocus  int
	setupErr    string
}

var (
	colorAccent  = lipgloss.Color("#7aa2f7") // Tokyo Night blue (Omarchy-friendly)
	colorGreen   = lipgloss.Color("#9ece6a")
	colorYellow  = lipgloss.Color("#e0af68")
	colorRed     = lipgloss.Color("#f7768e")
	colorMuted   = lipgloss.Color("#565f89")
	colorText    = lipgloss.Color("#c0caf5")
	colorSubtle  = lipgloss.Color("#a9b1d6")
	colorSurface = lipgloss.Color("#24283b")

	titleStyle = lipgloss.NewStyle().
			Bold(true).
			Foreground(colorAccent)

	sectionStyle = lipgloss.NewStyle().
			Bold(true).
			Foreground(colorYellow).
			MarginTop(1)

	selectedStyle = lipgloss.NewStyle().
			Background(colorSurface).
			Foreground(colorText).
			Bold(true)

	doneStyle = lipgloss.NewStyle().
			Foreground(colorMuted).
			Strikethrough(true)

	normalStyle = lipgloss.NewStyle().
			Foreground(colorText)

	checkDoneStyle = lipgloss.NewStyle().
			Foreground(colorGreen).
			Bold(true)

	checkOpenStyle = lipgloss.NewStyle().
			Foreground(colorAccent)

	mutedStyle = lipgloss.NewStyle().
			Foreground(colorMuted)

	errStyle = lipgloss.NewStyle().
			Foreground(colorRed).
			Bold(true)

	okStyle = lipgloss.NewStyle().
		Foreground(colorGreen)

	boxStyle = lipgloss.NewStyle().
			Border(lipgloss.RoundedBorder()).
			BorderForeground(colorAccent).
			Padding(1, 2)
)

// NewModel initializes the TUI model. If config is incomplete, it starts in setup mode.
func NewModel(cfg config.Config) Model {
	ti := textinput.New()
	ti.CharLimit = 240
	ti.Width = 60

	m := Model{
		cfg:   cfg,
		doc:   markdown.Parse(""),
		input: ti,
	}
	m.initSetupInputs(cfg)

	if !cfg.IsValid() {
		m.mode = modeSetup
	} else {
		m.mode = modeList
		m.client = github.NewClient(cfg)
		m.syncing = true
		m.statusInfo = "Cargando " + cfg.Path + "..."
	}

	return m
}

func (m *Model) initSetupInputs(cfg config.Config) {
	labels := []struct {
		placeholder string
		value       string
		secret      bool
	}{
		{"usuario-github (owner)", cfg.Owner, false},
		{"nombre-del-repositorio (repo)", cfg.Repo, false},
		{"main", cfg.Branch, false},
		{"_ToDo.md", cfg.Path, false},
		{"github_pat_...", cfg.Token, true},
	}

	inputs := make([]textinput.Model, len(labels))
	for i, l := range labels {
		t := textinput.New()
		t.Placeholder = l.placeholder
		t.SetValue(l.value)
		t.CharLimit = 200
		t.Width = 48
		if l.secret {
			t.EchoMode = textinput.EchoPassword
			t.EchoCharacter = '•'
		}
		inputs[i] = t
	}
	inputs[0].Focus()
	m.setupInputs = inputs
	m.setupFocus = 0
}

func autoSyncTickCmd() tea.Cmd {
	return tea.Tick(autoSyncInterval, func(t time.Time) tea.Msg {
		return autoSyncTickMsg(t)
	})
}

func (m Model) Init() tea.Cmd {
	if m.mode == modeSetup {
		return tea.Batch(textinput.Blink, autoSyncTickCmd())
	}
	return tea.Batch(m.fetchCmd(false), autoSyncTickCmd())
}

func (m Model) fetchCmd(silent bool) tea.Cmd {
	client := m.client
	etag := ""
	if silent {
		etag = m.etag
	}
	return func() tea.Msg {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		file, err := client.FetchIfModified(ctx, etag)
		return fetchedMsg{file: file, silent: silent, err: err}
	}
}

func (m Model) syncCmd(baseContent, baseSHA string, ops []markdown.Op) tea.Cmd {
	client := m.client
	opsCopy := append([]markdown.Op(nil), ops...)
	msg := buildCommitMessage(opsCopy)
	return func() tea.Msg {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		file, err := client.SyncOps(ctx, baseContent, baseSHA, opsCopy, msg)
		return syncedMsg{file: file, applied: len(opsCopy), err: err}
	}
}

func buildCommitMessage(ops []markdown.Op) string {
	if len(ops) == 1 {
		switch ops[0].Kind {
		case markdown.OpToggle:
			if ops[0].Done {
				return "todo(tui): complete task"
			}
			return "todo(tui): reopen task"
		case markdown.OpAdd:
			return "todo(tui): add task"
		case markdown.OpEdit:
			return "todo(tui): edit task"
		case markdown.OpDelete:
			return "todo(tui): delete task"
		}
	}
	return fmt.Sprintf("todo(tui): sync %d changes", len(ops))
}

func (m Model) visibleTasks() []markdown.TaskItem {
	all := m.doc.Tasks()
	out := make([]markdown.TaskItem, 0, len(all))
	q := strings.ToLower(strings.TrimSpace(m.filterStr))
	for _, t := range all {
		if m.hideDone && t.Done {
			continue
		}
		if q != "" && !strings.Contains(strings.ToLower(t.Text), q) && !strings.Contains(strings.ToLower(t.Section), q) {
			continue
		}
		out = append(out, t)
	}
	return out
}

func (m *Model) clampCursor() {
	vis := m.visibleTasks()
	if len(vis) == 0 {
		m.cursor = 0
		return
	}
	if m.cursor >= len(vis) {
		m.cursor = len(vis) - 1
	}
	if m.cursor < 0 {
		m.cursor = 0
	}
}

func (m *Model) queueOp(op markdown.Op) tea.Cmd {
	// Optimistic local update
	m.doc.ApplyOps([]markdown.Op{op})
	m.pendingOps = append(m.pendingOps, op)
	m.clampCursor()

	if !m.syncing && m.client != nil {
		m.syncing = true
		m.statusErr = ""
		m.statusInfo = "Sincronizando..."
		m.inFlightOps = len(m.pendingOps)
		return m.syncCmd(m.rawContent, m.sha, m.pendingOps)
	}
	return nil
}

func (m Model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.width = msg.Width
		m.height = msg.Height
		return m, nil

	case autoSyncTickMsg:
		nextTick := autoSyncTickCmd()
		if m.mode != modeSetup && m.client != nil && !m.syncing && !m.bgPolling && len(m.pendingOps) == 0 {
			m.bgPolling = true
			return m, tea.Batch(nextTick, m.fetchCmd(true))
		}
		return m, nextTick

	case fetchedMsg:
		if msg.silent {
			m.bgPolling = false
		} else {
			m.syncing = false
		}
		if errors.Is(msg.err, github.ErrNotModified) {
			return m, nil
		}
		if msg.err != nil {
			if !msg.silent {
				m.statusErr = msg.err.Error()
				m.statusInfo = ""
			}
			return m, nil
		}
		if msg.file.SHA != m.sha || !msg.silent {
			m.rawContent = msg.file.Content
			m.sha = msg.file.SHA
			if msg.file.ETag != "" {
				m.etag = msg.file.ETag
			}
			m.doc = markdown.Parse(msg.file.Content)
			if len(m.pendingOps) > 0 {
				m.doc.ApplyOps(m.pendingOps)
			}
			m.lastSynced = time.Now()
			m.statusErr = ""
			m.statusInfo = "Sincronizado"
			m.clampCursor()
		}
		return m, nil

	case syncedMsg:
		if msg.err != nil {
			m.syncing = false
			m.inFlightOps = 0
			m.statusErr = "Error al guardar (pulsa r para reintentar): " + msg.err.Error()
			m.statusInfo = ""
			return m, nil
		}
		m.rawContent = msg.file.Content
		m.sha = msg.file.SHA
		m.etag = ""
		if msg.applied <= len(m.pendingOps) {
			m.pendingOps = m.pendingOps[msg.applied:]
		} else {
			m.pendingOps = nil
		}
		m.inFlightOps = 0
		m.doc = markdown.Parse(msg.file.Content)
		if len(m.pendingOps) > 0 {
			// More operations were queued while this sync was in flight; flush them now!
			m.doc.ApplyOps(m.pendingOps)
			m.inFlightOps = len(m.pendingOps)
			m.clampCursor()
			return m, m.syncCmd(m.rawContent, m.sha, m.pendingOps)
		}
		m.syncing = false
		m.lastSynced = time.Now()
		m.statusErr = ""
		m.statusInfo = "Sincronizado"
		m.clampCursor()
		return m, nil

	case tea.KeyMsg:
		if msg.String() == "ctrl+c" {
			return m, tea.Quit
		}

		switch m.mode {
		case modeSetup:
			return m.updateSetup(msg)
		case modeAdd, modeEdit, modeFilter:
			return m.updateInput(msg)
		case modeConfirmDelete:
			return m.updateConfirmDelete(msg)
		default:
			return m.updateList(msg)
		}
	}

	return m, nil
}

func (m Model) updateSetup(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "esc":
		if m.cfg.IsValid() {
			m.mode = modeList
			return m, nil
		}
		return m, tea.Quit
	case "tab", "down":
		m.setupInputs[m.setupFocus].Blur()
		m.setupFocus = (m.setupFocus + 1) % len(m.setupInputs)
		m.setupInputs[m.setupFocus].Focus()
		return m, textinput.Blink
	case "shift+tab", "up":
		m.setupInputs[m.setupFocus].Blur()
		m.setupFocus = (m.setupFocus - 1 + len(m.setupInputs)) % len(m.setupInputs)
		m.setupInputs[m.setupFocus].Focus()
		return m, textinput.Blink
	case "enter":
		if m.setupFocus < len(m.setupInputs)-1 {
			m.setupInputs[m.setupFocus].Blur()
			m.setupFocus++
			m.setupInputs[m.setupFocus].Focus()
			return m, textinput.Blink
		}
		cfg := config.Config{
			Owner:  strings.TrimSpace(m.setupInputs[0].Value()),
			Repo:   strings.TrimSpace(m.setupInputs[1].Value()),
			Branch: strings.TrimSpace(m.setupInputs[2].Value()),
			Path:   strings.TrimSpace(m.setupInputs[3].Value()),
			Token:  strings.TrimSpace(m.setupInputs[4].Value()),
		}
		if cfg.Branch == "" {
			cfg.Branch = "main"
		}
		if cfg.Path == "" {
			cfg.Path = "_ToDo.md"
		}
		if !cfg.IsValid() {
			m.setupErr = "Rellena owner, repo, ruta y token de GitHub."
			return m, nil
		}
		if err := config.Save(cfg); err != nil {
			m.setupErr = "No se pudo guardar config: " + err.Error()
			return m, nil
		}
		m.cfg = cfg
		m.client = github.NewClient(cfg)
		m.mode = modeList
		m.setupErr = ""
		m.syncing = true
		m.statusErr = ""
		m.statusInfo = "Conectando con GitHub..."
		return m, m.fetchCmd(false)
	}

	var cmd tea.Cmd
	m.setupInputs[m.setupFocus], cmd = m.setupInputs[m.setupFocus].Update(msg)
	return m, cmd
}

func (m Model) updateList(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	vis := m.visibleTasks()

	switch msg.String() {
	case "q":
		return m, tea.Quit
	case "j", "down":
		if m.cursor < len(vis)-1 {
			m.cursor++
		}
	case "k", "up":
		if m.cursor > 0 {
			m.cursor--
		}
	case "g":
		m.cursor = 0
	case "G":
		if len(vis) > 0 {
			m.cursor = len(vis) - 1
		}
	case " ", "enter":
		if len(vis) > 0 && m.cursor < len(vis) {
			t := vis[m.cursor]
			cmd := m.queueOp(markdown.Op{
				Kind:   markdown.OpToggle,
				Target: t.Ref(),
				Done:   !t.Done,
			})
			return m, cmd
		}
	case "a":
		m.addSection = ""
		if len(vis) > 0 && m.cursor < len(vis) {
			m.addSection = vis[m.cursor].Section
		} else if secs := m.doc.Sections(); len(secs) > 0 {
			m.addSection = secs[0]
		}
		m.input.SetValue("")
		m.input.Placeholder = "Nueva tarea..."
		m.input.Focus()
		m.mode = modeAdd
		return m, textinput.Blink
	case "e":
		if len(vis) > 0 && m.cursor < len(vis) {
			t := vis[m.cursor]
			m.editTarget = t.Ref()
			m.input.SetValue(t.Text)
			m.input.CursorEnd()
			m.input.Placeholder = "Editar tarea..."
			m.input.Focus()
			m.mode = modeEdit
			return m, textinput.Blink
		}
	case "d":
		if len(vis) > 0 && m.cursor < len(vis) {
			m.mode = modeConfirmDelete
		}
	case "/":
		m.input.SetValue(m.filterStr)
		m.input.CursorEnd()
		m.input.Placeholder = "Filtrar tareas..."
		m.input.Focus()
		m.mode = modeFilter
		return m, textinput.Blink
	case "esc":
		if m.filterStr != "" {
			m.filterStr = ""
			m.clampCursor()
		}
	case "h":
		m.hideDone = !m.hideDone
		m.clampCursor()
	case "r":
		if !m.syncing && m.client != nil {
			m.syncing = true
			m.statusErr = ""
			if len(m.pendingOps) > 0 {
				m.statusInfo = "Reintentando sincronización..."
				m.inFlightOps = len(m.pendingOps)
				return m, m.syncCmd(m.rawContent, m.sha, m.pendingOps)
			}
			m.statusInfo = "Actualizando desde GitHub..."
			return m, m.fetchCmd(false)
		}
	case "c":
		m.initSetupInputs(m.cfg)
		m.mode = modeSetup
		return m, textinput.Blink
	}

	return m, nil
}

func (m Model) updateInput(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "esc":
		if m.mode == modeFilter {
			m.filterStr = ""
			m.clampCursor()
		}
		m.input.Blur()
		m.mode = modeList
		return m, nil
	case "enter":
		val := strings.TrimSpace(m.input.Value())
		m.input.Blur()
		prevMode := m.mode
		m.mode = modeList

		switch prevMode {
		case modeAdd:
			if val != "" {
				return m, m.queueOp(markdown.Op{
					Kind:    markdown.OpAdd,
					Target:  markdown.TaskRef{Section: m.addSection},
					NewText: val,
				})
			}
		case modeEdit:
			if val != "" {
				return m, m.queueOp(markdown.Op{
					Kind:    markdown.OpEdit,
					Target:  m.editTarget,
					NewText: val,
				})
			}
		case modeFilter:
			m.filterStr = val
			m.clampCursor()
		}
		return m, nil
	}

	var cmd tea.Cmd
	m.input, cmd = m.input.Update(msg)
	if m.mode == modeFilter {
		m.filterStr = m.input.Value()
		m.clampCursor()
	}
	return m, cmd
}

func (m Model) updateConfirmDelete(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "y", "Y", "enter":
		vis := m.visibleTasks()
		m.mode = modeList
		if len(vis) > 0 && m.cursor < len(vis) {
			t := vis[m.cursor]
			return m, m.queueOp(markdown.Op{
				Kind:   markdown.OpDelete,
				Target: t.Ref(),
			})
		}
	case "n", "N", "esc":
		m.mode = modeList
	}
	return m, nil
}

func (m Model) View() string {
	if m.mode == modeSetup {
		return m.viewSetup()
	}

	var b strings.Builder

	// Header
	allTasks := m.doc.Tasks()
	doneCount := 0
	for _, t := range allTasks {
		if t.Done {
			doneCount++
		}
	}
	pendingCount := len(allTasks) - doneCount

	headerLeft := titleStyle.Render(fmt.Sprintf("✦ %s/%s · %s", m.cfg.Owner, m.cfg.Repo, m.cfg.Path))
	headerRight := mutedStyle.Render(fmt.Sprintf("%d pendientes · %d hechas", pendingCount, doneCount))
	b.WriteString(headerLeft + "   " + headerRight + "\n")

	if m.filterStr != "" || m.hideDone {
		var badges []string
		if m.filterStr != "" {
			badges = append(badges, fmt.Sprintf("filtro: %q", m.filterStr))
		}
		if m.hideDone {
			badges = append(badges, "ocultando completadas")
		}
		b.WriteString(mutedStyle.Render("  ["+strings.Join(badges, " · ")+"]") + "\n")
	}

	// Task list
	vis := m.visibleTasks()
	if len(vis) == 0 {
		if m.syncing && m.sha == "" {
			b.WriteString("\n  " + mutedStyle.Render("Descargando tareas desde GitHub...") + "\n")
		} else {
			b.WriteString("\n  " + mutedStyle.Render("No hay tareas para mostrar. Pulsa 'a' para añadir una.") + "\n")
		}
	} else {
		// Simple viewport windowing for tall lists
		maxRows := 22
		if m.height > 10 {
			maxRows = m.height - 9
		}
		start := 0
		if m.cursor >= maxRows {
			start = m.cursor - maxRows + 1
		}
		end := start + maxRows
		if end > len(vis) {
			end = len(vis)
		}

		lastSec := "\x00"
		for i := start; i < end; i++ {
			t := vis[i]
			if t.Section != lastSec {
				lastSec = t.Section
				if t.Section != "" {
					b.WriteString(sectionStyle.Render("▸ "+t.Section) + "\n")
				}
			}

			indent := strings.ReplaceAll(t.Indent, "\t", "  ")
			var box string
			var text string
			if t.Done {
				box = checkDoneStyle.Render("[✓]")
				text = doneStyle.Render(t.Text)
			} else {
				box = checkOpenStyle.Render("[ ]")
				text = normalStyle.Render(t.Text)
			}

			prefix := "  "
			line := fmt.Sprintf("%s%s%s %s", prefix, indent, box, text)
			if i == m.cursor {
				prefix = "▶ "
				raw := fmt.Sprintf("%s%s%s %s", prefix, indent, box, t.Text)
				line = selectedStyle.Render(raw)
			}
			b.WriteString(line + "\n")
		}
	}

	// Contextual prompt bar
	b.WriteString("\n")
	switch m.mode {
	case modeAdd:
		secLabel := m.addSection
		if secLabel == "" {
			secLabel = "General"
		}
		b.WriteString(titleStyle.Render(fmt.Sprintf("Añadir en [%s]: ", secLabel)) + m.input.View() + "\n")
	case modeEdit:
		b.WriteString(titleStyle.Render("Editar: ") + m.input.View() + "\n")
	case modeFilter:
		b.WriteString(titleStyle.Render("Filtrar: ") + m.input.View() + "\n")
	case modeConfirmDelete:
		if len(vis) > 0 && m.cursor < len(vis) {
			b.WriteString(errStyle.Render(fmt.Sprintf("¿Eliminar %q? (y/n)", vis[m.cursor].Text)) + "\n")
		}
	}

	// Sync status line
	var statusLine string
	if m.statusErr != "" {
		statusLine = errStyle.Render("✗ " + m.statusErr)
	} else if m.syncing {
		statusLine = lipgloss.NewStyle().Foreground(colorYellow).Render("↻ " + m.statusInfo)
	} else if !m.lastSynced.IsZero() {
		statusLine = okStyle.Render("● Sincronizado " + m.lastSynced.Format("15:04:05"))
	} else {
		statusLine = mutedStyle.Render("○ Listo")
	}
	b.WriteString(statusLine + "\n")

	// Help bar
	help := "j/k mover · space marcar · a añadir · e editar · d borrar · / filtrar · h ocultar hechas · r sync · c config · q salir"
	b.WriteString(mutedStyle.Render(help))

	return "\n" + b.String() + "\n"
}

func (m Model) viewSetup() string {
	var b strings.Builder
	b.WriteString(titleStyle.Render("Configuración de Obsidian ToDo (GitHub API)") + "\n")
	b.WriteString(mutedStyle.Render("Se guardará en ~/.config/obsidian-todo/config.json (solo en tu equipo)") + "\n\n")

	names := []string{"GitHub Owner", "Repositorio ", "Rama        ", "Ruta nota   ", "GitHub PAT  "}
	for i, inp := range m.setupInputs {
		cursor := "  "
		if i == m.setupFocus {
			cursor = "▶ "
		}
		b.WriteString(fmt.Sprintf("%s%s %s\n", cursor, lipgloss.NewStyle().Foreground(colorSubtle).Render(names[i]+":"), inp.View()))
	}

	if m.setupErr != "" {
		b.WriteString("\n" + errStyle.Render("✗ "+m.setupErr) + "\n")
	}

	b.WriteString("\n" + mutedStyle.Render("Tab/↑/↓ cambiar campo · Enter siguiente/guardar · Esc cancelar"))
	return "\n" + boxStyle.Render(b.String()) + "\n"
}
