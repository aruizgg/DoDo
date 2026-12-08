package ui

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/charmbracelet/bubbles/textarea"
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
	modeAddRecurring
	modeEdit
	modeFilter
	modeConfirmDelete
	modeSetup
	modeAddBaseTask
	modeEditBaseTask
	modeBaseTaskDetail
	modeEditBaseNotes
	modeAddBaseSubtask
)

type recKind int

const (
	recWeekly recKind = iota
	recMonthly
	recInterval
	recYearly
)

type recWizard struct {
	focus        int // 0=title, 1=kind, 2=detail
	kind         recKind
	weekdays     [7]bool // Mon..Sun
	dayCursor    int
	monthDay     int
	monthLast    bool
	intervalDays int
	yearMonth    int
	yearDay      int
}

var weekdayCodes = [7]string{"mon", "tue", "wed", "thu", "fri", "sat", "sun"}
var weekdayLabels = [7]string{"L", "M", "X", "J", "V", "S", "D"}

func newRecWizard() recWizard {
	now := time.Now()
	w := recWizard{
		focus:        0,
		kind:         recWeekly,
		monthDay:     now.Day(),
		intervalDays: 14,
		yearMonth:    int(now.Month()),
		yearDay:      now.Day(),
	}
	w.weekdays[0] = true // Default Monday
	return w
}

func (w recWizard) compactRule() string {
	switch w.kind {
	case recWeekly:
		selected := make([]string, 0, 7)
		for i, on := range w.weekdays {
			if on {
				selected = append(selected, weekdayCodes[i])
			}
		}
		if len(selected) == 0 {
			selected = append(selected, "mon")
		}
		return "w:" + strings.Join(selected, ",")
	case recMonthly:
		if w.monthLast {
			return "m:last"
		}
		return fmt.Sprintf("m:%d", w.monthDay)
	case recInterval:
		return fmt.Sprintf("every:%dd", w.intervalDays)
	case recYearly:
		return fmt.Sprintf("y:%02d-%02d", w.yearMonth, w.yearDay)
	default:
		return "w:mon"
	}
}

type tabID int

const (
	tabHoy tabID = iota
	tabTareas
	tabCalendar
	tabRutinas
	tabRecurrentes
	tabTodo
	tabLog
)

type docKey string

const (
	docTodo      docKey = "todo"
	docRoutines  docKey = "routines"
	docRecurring docKey = "recurring"
	docLog       docKey = "log"
	docBaseTasks docKey = "basetasks"
)

type docState struct {
	path       string
	doc        *markdown.Document
	rawContent string
	sha        string
	etag       string
	pendingOps []markdown.Op
}

type visibleRow struct {
	key         docKey
	groupTitle  string
	groupColor  lipgloss.Color
	item        markdown.TaskItem
	baseTask    *markdown.BaseTask
	childTotal  int
	childDone   int
	isCollapsed bool
	collapseKey string
}

type fetchedAllMsg struct {
	files            map[docKey]github.RemoteFile
	baseTasksUpdated map[string]markdown.BaseTask
	baseTasksLive    map[string]bool
	baseTasksETag    string
	baseTasksChanged bool
	silent           bool
	toast            string
	err              error
}

type syncedDocMsg struct {
	key     docKey
	file    github.RemoteFile
	applied int
	logFile *github.RemoteFile
	toast   string
	err     error
}

type autoSyncTickMsg time.Time

const autoSyncInterval = 5 * time.Second

// Model is the Bubble Tea application state.
type Model struct {
	cfg    config.Config
	client *github.Client

	mode   viewMode
	tab    tabID
	width  int
	height int

	docs       map[docKey]*docState
	syncing    bool
	bgPolling  bool
	lastSynced time.Time
	statusErr  string
	statusInfo string

	cursor    int
	hideDone  bool
	filterStr string
	collapsed map[string]bool

	input      textinput.Model
	addDocKey  docKey
	addSection string
	addAfter   *markdown.TaskRef
	editDocKey docKey
	editTarget markdown.TaskRef
	recWiz     recWizard

	setupInputs []textinput.Model
	setupFocus  int
	setupErr    string

	// Obsidian Bases tasks (Archivos/Tareas/*.md)
	baseTasksDir  string
	baseTasksETag string
	baseTasks     map[string]markdown.BaseTask
	btViewFilter  baseTaskViewFilter
	btCatFilter   string
	detailPath    string
	detailCursor  int
	btInputs      []textinput.Model
	btFocus       int
	btEditPath    string
	btFormErr     string
	notesArea     textarea.Model

	// Calendar view state
	calDate       time.Time
	calTaskCursor int
}

var (
	colorAccent  = lipgloss.Color("#7aa2f7")
	colorCyan    = lipgloss.Color("#7dcfff")
	colorPurple  = lipgloss.Color("#bb9af7")
	colorGreen   = lipgloss.Color("#9ece6a")
	colorYellow  = lipgloss.Color("#e0af68")
	colorOrange  = lipgloss.Color("#ff9e64")
	colorRed     = lipgloss.Color("#f7768e")
	colorMuted   = lipgloss.Color("#565f89")
	colorBorder  = lipgloss.Color("#292e42")
	colorText    = lipgloss.Color("#c0caf5")
	colorSubtle  = lipgloss.Color("#a9b1d6")
	colorSurface = lipgloss.Color("#1f2335")

	titleStyle = lipgloss.NewStyle().Bold(true).Foreground(colorAccent)

	activeTabStyle = lipgloss.NewStyle().
			Bold(true).
			Foreground(colorAccent).
			Underline(true)

	inactiveTabStyle = lipgloss.NewStyle().Foreground(colorMuted)

	selectedStyle = lipgloss.NewStyle().
			Background(colorSurface).
			Foreground(colorText).
			Bold(true)

	doneStyle = lipgloss.NewStyle().
			Foreground(colorMuted).
			Strikethrough(true)

	normalStyle    = lipgloss.NewStyle().Foreground(colorText)
	checkDoneStyle = lipgloss.NewStyle().Foreground(colorGreen).Bold(true)
	checkOpenStyle = lipgloss.NewStyle().Foreground(colorAccent).Bold(true)
	checkRecStyle  = lipgloss.NewStyle().Foreground(colorPurple).Bold(true)
	mutedStyle     = lipgloss.NewStyle().Foreground(colorMuted)
	errStyle       = lipgloss.NewStyle().Foreground(colorRed).Bold(true)
	okStyle        = lipgloss.NewStyle().Foreground(colorGreen)

	boxStyle = lipgloss.NewStyle().
			Border(lipgloss.NormalBorder()).
			BorderForeground(colorAccent).
			Padding(1, 2)
)

func initDocs(cfg config.Config) map[docKey]*docState {
	todoPath := cfg.Path
	if todoPath == "" {
		todoPath = "_ToDo.md"
	}
	return map[docKey]*docState{
		docTodo:      {path: todoPath, doc: markdown.Parse("")},
		docRoutines:  {path: markdown.DeriveSiblingPath(todoPath, "_Rutinas.md"), doc: markdown.Parse("")},
		docRecurring: {path: markdown.DeriveSiblingPath(todoPath, "_Recurrentes.md"), doc: markdown.Parse("")},
		docLog:       {path: markdown.DeriveSiblingPath(todoPath, "_Log.md"), doc: markdown.Parse("")},
	}
}

func defaultTemplateFor(k docKey) string {
	switch k {
	case docRoutines:
		return fmt.Sprintf("---\nlast_reset: %s\n---\n\n## Rutina Diaria\n", markdown.TodayISO())
	case docRecurring:
		return "## Semanales\n\n## Mensuales\n"
	default:
		return ""
	}
}

// NewModel initializes the TUI model.
func NewModel(cfg config.Config) Model {
	ti := textinput.New()
	ti.CharLimit = 240
	ti.Width = 64

	m := Model{
		cfg:          cfg,
		tab:          tabHoy,
		docs:         initDocs(cfg),
		collapsed:    make(map[string]bool),
		input:        ti,
		baseTasksDir: defaultBaseTasksDir,
		baseTasks:    make(map[string]markdown.BaseTask),
		calDate:      time.Now(),
	}
	m.initSetupInputs(cfg)

	if !cfg.IsValid() {
		m.mode = modeSetup
	} else {
		m.mode = modeList
		m.client = github.NewClient(cfg)
		m.syncing = true
		m.statusInfo = "Cargando notas..."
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
	return tea.Batch(m.fetchAllCmd(false), autoSyncTickCmd())
}

func (m Model) fetchAllCmd(silent bool) tea.Cmd {
	client := m.client
	paths := map[docKey]string{
		docTodo:      m.docs[docTodo].path,
		docRoutines:  m.docs[docRoutines].path,
		docRecurring: m.docs[docRecurring].path,
		docLog:       m.docs[docLog].path,
	}
	etags := map[docKey]string{}
	dirETag := ""
	if silent {
		for k, d := range m.docs {
			etags[k] = d.etag
		}
		dirETag = m.baseTasksETag
	}
	baseTasksDir := m.baseTasksDir
	if baseTasksDir == "" {
		baseTasksDir = defaultBaseTasksDir
	}
	existingSHAs := make(map[string]string, len(m.baseTasks))
	for p, bt := range m.baseTasks {
		existingSHAs[p] = bt.SHA
	}

	return func() tea.Msg {
		ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
		defer cancel()

		out := make(map[docKey]github.RemoteFile)
		var toast string

		for _, k := range []docKey{docTodo, docRoutines, docRecurring, docLog} {
			f, err := client.FetchFile(ctx, paths[k], etags[k])
			if errors.Is(err, github.ErrNotModified) {
				continue
			}
			if errors.Is(err, github.ErrNotFound) {
				out[k] = github.RemoteFile{Path: paths[k]}
				continue
			}
			if err != nil {
				if k == docTodo {
					return fetchedAllMsg{silent: silent, err: err}
				}
				continue
			}
			out[k] = f
		}

		// Automatic daily routine reset check
		if rf, ok := out[docRoutines]; ok && strings.TrimSpace(rf.Content) != "" && rf.SHA != "" {
			today := markdown.TodayISO()
			lastReset := markdown.GetLastResetDate(rf.Content)
			if lastReset == "" {
				stamped := markdown.SetLastResetDate(rf.Content, today)
				if newSHA, err := client.UpsertFile(ctx, paths[docRoutines], stamped, rf.SHA, "todo(_Rutinas.md): init last_reset"); err == nil {
					rf.Content = stamped
					rf.SHA = newSHA
					rf.ETag = ""
					out[docRoutines] = rf
				}
			} else if lastReset < today {
				res := markdown.ResetRoutinesContent(rf.Content, today)
				if newSHA, err := client.UpsertFile(ctx, paths[docRoutines], res.ResetContent, rf.SHA, fmt.Sprintf("todo(_Rutinas.md): daily reset (%s)", today)); err == nil {
					rf.Content = res.ResetContent
					rf.SHA = newSHA
					rf.ETag = ""
					out[docRoutines] = rf
					toast = fmt.Sprintf("↻ Rutinas reseteadas para %s", today)
					if len(res.CompletedNames) > 0 {
						logDate := res.PrevDate
						if logDate == "" {
							logDate = lastReset
						}
						entry := fmt.Sprintf("- %s | rutinas: %d/%d | %s", logDate, len(res.CompletedNames), res.TotalCount, strings.Join(res.CompletedNames, ", "))
						if lf, lerr := client.PrependLogEntry(ctx, paths[docLog], entry); lerr == nil {
							out[docLog] = lf
						}
					}
				}
			}
		}

		// Sync Obsidian Bases tasks in Archivos/Tareas/*.md using ListDirectory + SHA diffing
		var btUpdated map[string]markdown.BaseTask
		var btLive map[string]bool
		var newDirETag string
		btChanged := false

		entries, etag, derr := client.ListDirectory(ctx, baseTasksDir, dirETag)
		if derr == nil {
			btChanged = true
			newDirETag = etag
			btLive = make(map[string]bool, len(entries))
			toFetch := make([]github.DirEntry, 0)
			for _, e := range entries {
				if e.Type != "file" || !strings.HasSuffix(strings.ToLower(e.Name), ".md") {
					continue
				}
				btLive[e.Path] = true
				if existingSHAs[e.Path] != e.SHA {
					toFetch = append(toFetch, e)
				}
			}
			if len(toFetch) > 0 {
				btUpdated = make(map[string]markdown.BaseTask, len(toFetch))
				var mu sync.Mutex
				var wg sync.WaitGroup
				sem := make(chan struct{}, 6)
				for _, entry := range toFetch {
					wg.Add(1)
					go func(ent github.DirEntry) {
						defer wg.Done()
						sem <- struct{}{}
						defer func() { <-sem }()
						f, ferr := client.FetchFile(ctx, ent.Path, "")
						if ferr != nil {
							return
						}
						parsed := markdown.ParseBaseTask(f.Path, f.SHA, f.Content)
						mu.Lock()
						btUpdated[f.Path] = parsed
						mu.Unlock()
					}(entry)
				}
				wg.Wait()
			}
		} else if errors.Is(derr, github.ErrNotFound) {
			btChanged = true
			btLive = map[string]bool{}
		}

		return fetchedAllMsg{
			files:            out,
			baseTasksUpdated: btUpdated,
			baseTasksLive:    btLive,
			baseTasksETag:    newDirETag,
			baseTasksChanged: btChanged,
			silent:           silent,
			toast:            toast,
		}
	}
}

func (m Model) syncDocCmd(k docKey, ops []markdown.Op, logEntry, toast string) tea.Cmd {
	client := m.client
	d := m.docs[k]
	filePath := d.path
	logPath := m.docs[docLog].path
	baseContent := d.rawContent
	baseSHA := d.sha
	opsCopy := append([]markdown.Op(nil), ops...)
	msg := fmt.Sprintf("todo(%s): sync %d changes", k, len(opsCopy))
	tmpl := defaultTemplateFor(k)

	return func() tea.Msg {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()

		file, err := client.SyncFileOps(ctx, filePath, baseContent, baseSHA, opsCopy, msg, tmpl)
		if err != nil {
			return syncedDocMsg{key: k, err: err}
		}

		var lf *github.RemoteFile
		if logEntry != "" {
			if updatedLog, lerr := client.PrependLogEntry(ctx, logPath, logEntry); lerr == nil {
				lf = &updatedLog
			}
		}
		return syncedDocMsg{key: k, file: file, applied: len(opsCopy), logFile: lf, toast: toast}
	}
}

func (m Model) totalPendingOps() int {
	return len(m.docs[docTodo].pendingOps) + len(m.docs[docRoutines].pendingOps) + len(m.docs[docRecurring].pendingOps)
}

func (m Model) visibleRows() []visibleRow {
	q := strings.ToLower(strings.TrimSpace(m.filterStr))
	today := markdown.TodayISO()
	rows := make([]visibleRow, 0)

	matches := func(t markdown.TaskItem) bool {
		if m.hideDone && t.Done {
			return false
		}
		if q != "" && !strings.Contains(strings.ToLower(t.Text), q) && !strings.Contains(strings.ToLower(t.Section), q) {
			return false
		}
		return true
	}

	appendTasks := func(k docKey, items []markdown.TaskItem, col lipgloss.Color, fallback string) {
		indentOf := func(t markdown.TaskItem) int {
			lvl := len(strings.ReplaceAll(t.Indent, "\t", "  ")) / 2
			if lvl > 3 {
				lvl = 3
			}
			return lvl
		}

		// Filter first while keeping order
		filtered := make([]markdown.TaskItem, 0, len(items))
		for _, t := range items {
			if matches(t) {
				filtered = append(filtered, t)
			}
		}

		hiddenAbove := -1
		for idx, t := range filtered {
			lvl := indentOf(t)
			if hiddenAbove >= 0 {
				if lvl > hiddenAbove {
					continue
				}
				hiddenAbove = -1
			}

			childTotal := 0
			childDone := 0
			for j := idx + 1; j < len(filtered); j++ {
				if indentOf(filtered[j]) <= lvl {
					break
				}
				childTotal++
				if filtered[j].Done {
					childDone++
				}
			}

			ck := fmt.Sprintf("%s:%s:%s:%d", k, t.Section, t.Text, t.Occurrence)
			isCol := childTotal > 0 && m.collapsed[ck]
			if isCol {
				hiddenAbove = lvl
			}

			sec := t.Section
			if sec == "" {
				sec = fallback
			}
			rows = append(rows, visibleRow{
				key:         k,
				groupTitle:  sec,
				groupColor:  col,
				item:        t,
				childTotal:  childTotal,
				childDone:   childDone,
				isCollapsed: isCol,
				collapseKey: ck,
			})
		}
	}

	switch m.tab {
	case tabHoy:
		for _, t := range m.docs[docRecurring].doc.Tasks() {
			if markdown.IsTaskDueOrOverdue(t.Text, today) && matches(t) {
				rows = append(rows, visibleRow{
					key:        docRecurring,
					groupTitle: "TOCA HOY (RECURRENTES)",
					groupColor: colorPurple,
					item:       t,
				})
			}
		}
		for _, bt := range m.upcomingBaseTasks(today) {
			btCopy := bt
			rows = append(rows, visibleRow{
				key:        docBaseTasks,
				groupTitle: "ENTREGAS / HITOS (≤7d)",
				groupColor: colorRed,
				baseTask:   &btCopy,
			})
		}
		appendTasks(docRoutines, m.docs[docRoutines].doc.Tasks(), colorCyan, "RUTINA DIARIA")
		appendTasks(docTodo, m.docs[docTodo].doc.Tasks(), colorYellow, "TODO")
	case tabTareas:
		for _, bt := range m.filteredBaseTasks() {
			btCopy := bt
			rows = append(rows, visibleRow{
				key:        docBaseTasks,
				groupTitle: "TAREAS (" + m.btViewFilter.label() + ")",
				groupColor: colorAccent,
				baseTask:   &btCopy,
			})
		}
	case tabRutinas:
		appendTasks(docRoutines, m.docs[docRoutines].doc.Tasks(), colorCyan, "RUTINA DIARIA")
	case tabRecurrentes:
		items := append([]markdown.TaskItem(nil), m.docs[docRecurring].doc.Tasks()...)
		sort.SliceStable(items, func(i, j int) bool {
			di := markdown.ExtractDueDate(items[i].Text)
			dj := markdown.ExtractDueDate(items[j].Text)
			if di == "" {
				di = "9999-99-99"
			}
			if dj == "" {
				dj = "9999-99-99"
			}
			return di < dj
		})
		appendTasks(docRecurring, items, colorPurple, "RECURRENTES")
	case tabTodo:
		appendTasks(docTodo, m.docs[docTodo].doc.Tasks(), colorYellow, "TODO")
	}
	return rows
}

func (m *Model) clampCursor() {
	vis := m.visibleRows()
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

func (m *Model) queueOp(k docKey, op markdown.Op, logEntry, toast string) tea.Cmd {
	d := m.docs[k]
	d.doc.ApplyOps([]markdown.Op{op})
	d.pendingOps = append(d.pendingOps, op)
	m.clampCursor()

	if !m.syncing && m.client != nil {
		m.syncing = true
		m.statusErr = ""
		m.statusInfo = "Sincronizando..."
		return m.syncDocCmd(k, d.pendingOps, logEntry, toast)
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
		if m.mode != modeSetup && m.client != nil && !m.syncing && !m.bgPolling && m.totalPendingOps() == 0 {
			m.bgPolling = true
			return m, tea.Batch(nextTick, m.fetchAllCmd(true))
		}
		return m, nextTick

	case fetchedAllMsg:
		if msg.silent {
			m.bgPolling = false
		} else {
			m.syncing = false
		}
		if msg.err != nil {
			if !msg.silent {
				m.statusErr = msg.err.Error()
				m.statusInfo = ""
			}
			return m, nil
		}
		changed := !msg.silent
		for k, f := range msg.files {
			d := m.docs[k]
			if f.SHA != d.sha || !msg.silent {
				d.rawContent = f.Content
				d.sha = f.SHA
				if f.ETag != "" {
					d.etag = f.ETag
				}
				d.doc = markdown.Parse(f.Content)
				if len(d.pendingOps) > 0 {
					d.doc.ApplyOps(d.pendingOps)
				}
				changed = true
			}
		}
		if msg.baseTasksChanged {
			if m.baseTasks == nil {
				m.baseTasks = make(map[string]markdown.BaseTask)
			}
			for p := range m.baseTasks {
				if !msg.baseTasksLive[p] {
					delete(m.baseTasks, p)
					changed = true
				}
			}
			for p, bt := range msg.baseTasksUpdated {
				m.baseTasks[p] = bt
				changed = true
			}
			if msg.baseTasksETag != "" {
				m.baseTasksETag = msg.baseTasksETag
			}
		}
		if changed {
			m.lastSynced = time.Now()
			m.statusErr = ""
			if msg.toast != "" {
				m.statusInfo = msg.toast
			} else {
				m.statusInfo = "Sincronizado"
			}
			m.clampCursor()
		}
		return m, nil

	case deletedBaseTaskMsg:
		m.syncing = false
		if msg.err != nil {
			m.statusErr = "Error al eliminar tarea: " + msg.err.Error()
			m.statusInfo = ""
			return m, nil
		}
		delete(m.baseTasks, msg.path)
		m.baseTasksETag = ""
		m.lastSynced = time.Now()
		m.statusErr = ""
		m.statusInfo = msg.toast
		m.clampCursor()
		return m, nil

	case syncedBaseTaskMsg:
		m.syncing = false
		if msg.err != nil {
			m.statusErr = "Error al guardar tarea (pulsa r): " + msg.err.Error()
			m.statusInfo = ""
			return m, nil
		}
		if m.baseTasks == nil {
			m.baseTasks = make(map[string]markdown.BaseTask)
		}
		m.baseTasks[msg.task.Path] = msg.task
		m.baseTasksETag = ""
		m.lastSynced = time.Now()
		m.statusErr = ""
		if msg.toast != "" {
			m.statusInfo = msg.toast
		} else {
			m.statusInfo = "Sincronizado"
		}
		m.clampCursor()
		return m, nil

	case syncedDocMsg:
		if msg.err != nil {
			m.syncing = false
			m.statusErr = "Error al guardar (pulsa r): " + msg.err.Error()
			m.statusInfo = ""
			return m, nil
		}
		d := m.docs[msg.key]
		d.rawContent = msg.file.Content
		d.sha = msg.file.SHA
		d.etag = ""
		if msg.applied <= len(d.pendingOps) {
			d.pendingOps = d.pendingOps[msg.applied:]
		} else {
			d.pendingOps = nil
		}
		d.doc = markdown.Parse(msg.file.Content)
		if len(d.pendingOps) > 0 {
			d.doc.ApplyOps(d.pendingOps)
		}
		if msg.logFile != nil {
			ld := m.docs[docLog]
			ld.rawContent = msg.logFile.Content
			ld.sha = msg.logFile.SHA
			ld.etag = ""
		}

		// Flush any other pending ops queued while syncing
		for _, k := range []docKey{docTodo, docRoutines, docRecurring} {
			if len(m.docs[k].pendingOps) > 0 {
				return m, m.syncDocCmd(k, m.docs[k].pendingOps, "", "")
			}
		}

		m.syncing = false
		m.lastSynced = time.Now()
		m.statusErr = ""
		if msg.toast != "" {
			m.statusInfo = msg.toast
		} else {
			m.statusInfo = "Sincronizado"
		}
		m.clampCursor()
		return m, nil

	case tea.KeyMsg:
		if msg.String() == "ctrl+c" {
			return m, tea.Quit
		}
		switch m.mode {
		case modeSetup:
			return m.updateSetup(msg)
		case modeAddRecurring:
			return m.updateAddRecurring(msg)
		case modeAddBaseTask, modeEditBaseTask:
			return m.updateBaseTaskForm(msg)
		case modeBaseTaskDetail:
			return m.updateBaseTaskDetail(msg)
		case modeEditBaseNotes:
			return m.updateEditBaseNotes(msg)
		case modeAddBaseSubtask:
			return m.updateAddBaseSubtask(msg)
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
			m.setupErr = "Rellena owner, repo, ruta y token."
			return m, nil
		}
		if err := config.Save(cfg); err != nil {
			m.setupErr = "No se pudo guardar config: " + err.Error()
			return m, nil
		}
		m.cfg = cfg
		m.docs = initDocs(cfg)
		m.baseTasks = make(map[string]markdown.BaseTask)
		m.baseTasksETag = ""
		m.client = github.NewClient(cfg)
		m.mode = modeList
		m.setupErr = ""
		m.syncing = true
		m.statusErr = ""
		m.statusInfo = "Conectando con GitHub..."
		return m, m.fetchAllCmd(false)
	}
	var cmd tea.Cmd
	m.setupInputs[m.setupFocus], cmd = m.setupInputs[m.setupFocus].Update(msg)
	return m, cmd
}

func (m Model) updateList(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	if m.tab == tabCalendar {
		return m.updateCalendar(msg)
	}

	vis := m.visibleRows()

	switch msg.String() {
	case "q":
		return m, tea.Quit
	case "1":
		m.tab = tabHoy
		m.cursor = 0
	case "2":
		m.tab = tabTareas
		m.cursor = 0
	case "3":
		m.tab = tabCalendar
		m.cursor = 0
	case "4":
		m.tab = tabRutinas
		m.cursor = 0
	case "5":
		m.tab = tabRecurrentes
		m.cursor = 0
	case "6":
		m.tab = tabTodo
		m.cursor = 0
	case "7":
		m.tab = tabLog
		m.cursor = 0
	case "tab":
		m.tab = (m.tab + 1) % 7
		m.cursor = 0
	case "shift+tab":
		m.tab = (m.tab + 6) % 7
		m.cursor = 0
	case "v":
		if m.tab == tabTareas {
			m.btViewFilter = (m.btViewFilter + 1) % 3
			m.cursor = 0
			m.clampCursor()
		}
	case "f":
		if m.tab == tabTareas {
			cats := m.baseTaskCategories()
			if len(cats) == 0 {
				m.btCatFilter = ""
			} else if m.btCatFilter == "" {
				m.btCatFilter = cats[0]
			} else {
				next := ""
				for i, c := range cats {
					if strings.EqualFold(c, m.btCatFilter) {
						if i+1 < len(cats) {
							next = cats[i+1]
						}
						break
					}
				}
				m.btCatFilter = next
			}
			m.cursor = 0
			m.clampCursor()
		}
	case "j", "down":
		if m.cursor < len(vis)-1 {
			m.cursor++
		}
	case "k", "up":
		if m.cursor > 0 {
			m.cursor--
		}
	case "K":
		if m.tab != tabLog && len(vis) > 0 && m.cursor < len(vis) && vis[m.cursor].baseTask == nil {
			row := vis[m.cursor]
			oldCursor := m.cursor
			ref := row.item.Ref()
			cmd := m.queueOp(row.key, markdown.Op{
				Kind:      markdown.OpMoveOrder,
				Target:    ref,
				Direction: "up",
			}, "", "")
			newVis := m.visibleRows()
			moved := false
			for i, r := range newVis {
				if r.key == row.key && r.item.Ref() == ref {
					m.cursor = i
					moved = true
					break
				}
			}
			if moved && m.cursor == oldCursor && oldCursor > 0 {
				for i := oldCursor - 1; i >= 0; i-- {
					if newVis[i].key == row.key && newVis[i].item.Section == ref.Section && newVis[i].item.Text == ref.Text {
						m.cursor = i
						break
					}
				}
			}
			m.clampCursor()
			return m, cmd
		}
	case "J":
		if m.tab != tabLog && len(vis) > 0 && m.cursor < len(vis) && vis[m.cursor].baseTask == nil {
			row := vis[m.cursor]
			oldCursor := m.cursor
			ref := row.item.Ref()
			cmd := m.queueOp(row.key, markdown.Op{
				Kind:      markdown.OpMoveOrder,
				Target:    ref,
				Direction: "down",
			}, "", "")
			newVis := m.visibleRows()
			moved := false
			for i, r := range newVis {
				if r.key == row.key && r.item.Ref() == ref {
					m.cursor = i
					moved = true
					break
				}
			}
			if moved && m.cursor == oldCursor && oldCursor < len(newVis)-1 {
				for i := oldCursor + 1; i < len(newVis); i++ {
					if newVis[i].key == row.key && newVis[i].item.Section == ref.Section && newVis[i].item.Text == ref.Text {
						m.cursor = i
						break
					}
				}
			}
			m.clampCursor()
			return m, cmd
		}
	case "m":
		if m.tab != tabLog && len(vis) > 0 && m.cursor < len(vis) {
			row := vis[m.cursor]
			if row.key == docTodo && strings.TrimSpace(row.item.Indent) == "" {
				var targetSec string
				if markdown.IsProximamenteSection(row.item.Section) {
					targetSec = "Hoy"
					for _, sec := range m.docs[docTodo].doc.Sections() {
						if !markdown.IsProximamenteSection(sec) {
							targetSec = sec
							break
						}
					}
				} else {
					targetSec = "Próximamente"
					for _, sec := range m.docs[docTodo].doc.Sections() {
						if markdown.IsProximamenteSection(sec) {
							targetSec = sec
							break
						}
					}
				}
				toast := fmt.Sprintf("→ movida a %s", targetSec)
				return m, m.queueOp(docTodo, markdown.Op{
					Kind:       markdown.OpMoveSection,
					Target:     row.item.Ref(),
					NewSection: targetSec,
				}, "", toast)
			}
		}
	case "g":
		m.cursor = 0
	case "G":
		if len(vis) > 0 {
			m.cursor = len(vis) - 1
		}
	case " ", "enter":
		if m.tab != tabLog && len(vis) > 0 && m.cursor < len(vis) {
			row := vis[m.cursor]
			if row.baseTask != nil {
				if msg.String() == "enter" && m.tab == tabTareas {
					m.detailPath = row.baseTask.Path
					m.detailCursor = 0
					m.mode = modeBaseTaskDetail
					return m, nil
				}
				return m, m.toggleBaseTaskEstado(*row.baseTask)
			}
			if row.key == docRecurring && !row.item.Done {
				today := markdown.TodayISO()
				cleanTitle := markdown.CleanTaskTitle(row.item.Text)
				if m.tab == tabRecurrentes && !markdown.IsTaskDueOrOverdue(row.item.Text, today) {
					revertedText := markdown.RevertTaskDueToToday(row.item.Text, today)
					toast := fmt.Sprintf("↺ %s → devuelta a Hoy", cleanTitle)
					return m, m.queueOp(docRecurring, markdown.Op{
						Kind:    markdown.OpEdit,
						Target:  row.item.Ref(),
						NewText: revertedText,
					}, "", toast)
				}
				nextText, nextDue := markdown.RescheduleTaskText(row.item.Text, today)
				logEntry := fmt.Sprintf("- %s | recurrente: %s (próxima: %s)", today, cleanTitle, nextDue)
				toast := fmt.Sprintf("✓ %s → próxima: %s", cleanTitle, nextDue)
				return m, m.queueOp(docRecurring, markdown.Op{
					Kind:    markdown.OpEdit,
					Target:  row.item.Ref(),
					NewText: nextText,
				}, logEntry, toast)
			}
			nextDone := !row.item.Done
			todoCmd := m.queueOp(row.key, markdown.Op{
				Kind:   markdown.OpToggle,
				Target: row.item.Ref(),
				Done:   nextDone,
			}, "", "")
			if row.key == docTodo {
				if linkedBT, linkedSub := m.findLinkedBaseSubtask(row.item.Text); linkedBT != nil && linkedSub != nil {
					if linkedSub.Done != nextDone {
						btCmd := m.setBaseSubtaskDone(*linkedBT, *linkedSub, nextDone)
						return m, tea.Batch(todoCmd, btCmd)
					}
				} else if linked := m.findLinkedBaseTask(row.item.Text); linked != nil && linked.Estado != nextDone {
					btCmd := m.setBaseTaskEstado(*linked, nextDone)
					return m, tea.Batch(todoCmd, btCmd)
				}
			}
			return m, todoCmd
		}
	case "a":
		if m.tab == tabLog {
			return m, nil
		}
		if m.tab == tabTareas {
			return m, m.openAddBaseTaskWizard()
		}
		m.addAfter = nil
		switch m.tab {
		case tabRutinas:
			m.addDocKey = docRoutines
		case tabRecurrentes:
			m.addDocKey = docRecurring
		default:
			m.addDocKey = docTodo
			if len(vis) > 0 && m.cursor < len(vis) && vis[m.cursor].baseTask == nil {
				m.addDocKey = vis[m.cursor].key
			}
		}
		m.addSection = ""
		if len(vis) > 0 && m.cursor < len(vis) && vis[m.cursor].baseTask == nil && vis[m.cursor].key == m.addDocKey {
			m.addSection = vis[m.cursor].item.Section
		} else if secs := m.docs[m.addDocKey].doc.Sections(); len(secs) > 0 {
			m.addSection = secs[0]
		}
		m.input.SetValue("")
		if m.addDocKey == docRecurring {
			m.recWiz = newRecWizard()
			m.input.Placeholder = "Nombre de la tarea recurrente..."
			m.input.Focus()
			m.mode = modeAddRecurring
			return m, textinput.Blink
		}
		m.input.Placeholder = "Nueva tarea..."
		m.input.Focus()
		m.mode = modeAdd
		return m, textinput.Blink
	case "s":
		if m.tab != tabLog && len(vis) > 0 && m.cursor < len(vis) {
			row := vis[m.cursor]
			if row.baseTask != nil {
				m.detailPath = row.baseTask.Path
				m.detailCursor = 0
				m.input.SetValue("")
				m.input.Placeholder = "Nueva subtarea en # Subtareas..."
				m.input.Focus()
				m.mode = modeAddBaseSubtask
				return m, textinput.Blink
			}
			ref := row.item.Ref()
			m.addDocKey = row.key
			m.addSection = row.item.Section
			m.addAfter = &ref
			m.collapsed[row.collapseKey] = false
			m.input.SetValue("")
			m.input.Placeholder = "Nueva subtarea..."
			m.input.Focus()
			m.mode = modeAdd
			return m, textinput.Blink
		}
	case "z", "n":
		if m.tab != tabLog && len(vis) > 0 && m.cursor < len(vis) {
			row := vis[m.cursor]
			if row.baseTask != nil {
				m.detailPath = row.baseTask.Path
				m.detailCursor = 0
				m.mode = modeBaseTaskDetail
				return m, nil
			}
			if row.key == docTodo {
				if linkedBT, linkedSub := m.findLinkedBaseSubtask(row.item.Text); linkedBT != nil {
					m.detailPath = linkedBT.Path
					m.detailCursor = 0
					if linkedSub != nil {
						for idx, s := range linkedBT.Subtasks {
							if s.LineIndex == linkedSub.LineIndex {
								m.detailCursor = idx
								break
							}
						}
					}
					m.mode = modeBaseTaskDetail
					return m, nil
				}
				if linked := m.findLinkedBaseTask(row.item.Text); linked != nil {
					m.detailPath = linked.Path
					m.detailCursor = 0
					m.mode = modeBaseTaskDetail
					return m, nil
				}
			}
			if msg.String() == "z" && row.childTotal > 0 {
				m.collapsed[row.collapseKey] = !m.collapsed[row.collapseKey]
				m.clampCursor()
			}
		}
	case ">", "]":
		if m.tab != tabLog && len(vis) > 0 && m.cursor < len(vis) && vis[m.cursor].baseTask == nil {
			row := vis[m.cursor]
			return m, m.queueOp(row.key, markdown.Op{
				Kind:   markdown.OpIndent,
				Target: row.item.Ref(),
			}, "", "")
		}
	case "<", "[":
		if m.tab != tabLog && len(vis) > 0 && m.cursor < len(vis) && vis[m.cursor].baseTask == nil {
			row := vis[m.cursor]
			return m, m.queueOp(row.key, markdown.Op{
				Kind:   markdown.OpOutdent,
				Target: row.item.Ref(),
			}, "", "")
		}
	case "t":
		if m.tab != tabLog && len(vis) > 0 && m.cursor < len(vis) {
			row := vis[m.cursor]
			if row.baseTask != nil {
				return m, m.sendBaseTaskToToday(*row.baseTask)
			}
		}
	case "e":
		if m.tab != tabLog && len(vis) > 0 && m.cursor < len(vis) {
			row := vis[m.cursor]
			if row.baseTask != nil {
				return m, m.openEditBaseTaskModal(*row.baseTask)
			}
			m.editDocKey = row.key
			m.editTarget = row.item.Ref()
			m.input.SetValue(row.item.Text)
			m.input.CursorEnd()
			m.input.Focus()
			m.mode = modeEdit
			return m, textinput.Blink
		}
	case "d":
		if m.tab != tabLog && len(vis) > 0 && m.cursor < len(vis) {
			m.mode = modeConfirmDelete
		}
	case "/":
		m.input.SetValue(m.filterStr)
		m.input.CursorEnd()
		m.input.Placeholder = "Filtrar..."
		m.input.Focus()
		m.mode = modeFilter
		return m, textinput.Blink
	case "esc":
		if m.filterStr != "" {
			m.filterStr = ""
			m.clampCursor()
		}
	case "h", "o":
		m.hideDone = !m.hideDone
		if m.hideDone {
			m.statusInfo = "Ocultando tareas hechas"
		} else {
			m.statusInfo = "Mostrando tareas hechas"
		}
		m.clampCursor()
	case "r":
		if !m.syncing && m.client != nil {
			m.syncing = true
			m.statusErr = ""
			m.statusInfo = "Sincronizando..."
			for _, k := range []docKey{docTodo, docRoutines, docRecurring} {
				if len(m.docs[k].pendingOps) > 0 {
					return m, m.syncDocCmd(k, m.docs[k].pendingOps, "", "")
				}
			}
			return m, m.fetchAllCmd(false)
		}
	case "c":
		m.initSetupInputs(m.cfg)
		m.mode = modeSetup
		return m, textinput.Blink
	}
	return m, nil
}

func (m Model) updateAddRecurring(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	key := msg.String()
	switch key {
	case "esc":
		m.input.Blur()
		m.mode = modeList
		return m, nil
	case "tab", "down":
		m.recWiz.focus = (m.recWiz.focus + 1) % 3
		if m.recWiz.focus == 0 {
			m.input.Focus()
			return m, textinput.Blink
		}
		m.input.Blur()
		return m, nil
	case "shift+tab", "up":
		m.recWiz.focus = (m.recWiz.focus + 2) % 3
		if m.recWiz.focus == 0 {
			m.input.Focus()
			return m, textinput.Blink
		}
		m.input.Blur()
		return m, nil
	case "ctrl+s":
		return m.commitAddRecurring()
	}

	switch m.recWiz.focus {
	case 0: // Title text input
		if key == "enter" {
			m.recWiz.focus = 1
			m.input.Blur()
			return m, nil
		}
		var cmd tea.Cmd
		m.input, cmd = m.input.Update(msg)
		return m, cmd

	case 1: // Recurrence kind selector
		switch key {
		case "left", "h":
			m.recWiz.kind = (m.recWiz.kind + 3) % 4
		case "right", "l":
			m.recWiz.kind = (m.recWiz.kind + 1) % 4
		case "1":
			m.recWiz.kind = recWeekly
		case "2":
			m.recWiz.kind = recMonthly
		case "3":
			m.recWiz.kind = recInterval
		case "4":
			m.recWiz.kind = recYearly
		case "enter":
			m.recWiz.focus = 2
		}
		return m, nil

	case 2: // Kind-specific detail
		if key == "enter" {
			return m.commitAddRecurring()
		}
		switch m.recWiz.kind {
		case recWeekly:
			switch key {
			case "left", "h":
				m.recWiz.dayCursor = (m.recWiz.dayCursor + 6) % 7
			case "right", "l":
				m.recWiz.dayCursor = (m.recWiz.dayCursor + 1) % 7
			case " ":
				m.toggleRecWeekday(m.recWiz.dayCursor)
			case "1", "2", "3", "4", "5", "6", "7":
				idx := int(key[0] - '1')
				m.recWiz.dayCursor = idx
				m.toggleRecWeekday(idx)
			}
		case recMonthly:
			switch key {
			case "left", "h", "-":
				m.recWiz.monthLast = false
				m.recWiz.monthDay--
				if m.recWiz.monthDay < 1 {
					m.recWiz.monthDay = 31
				}
			case "right", "l", "+", "=":
				m.recWiz.monthLast = false
				m.recWiz.monthDay++
				if m.recWiz.monthDay > 31 {
					m.recWiz.monthDay = 1
				}
			case "u", " ":
				m.recWiz.monthLast = !m.recWiz.monthLast
			}
		case recInterval:
			switch key {
			case "left", "h", "-":
				if m.recWiz.intervalDays > 1 {
					m.recWiz.intervalDays--
				}
			case "right", "l", "+", "=":
				if m.recWiz.intervalDays < 365 {
					m.recWiz.intervalDays++
				}
			}
		case recYearly:
			switch key {
			case "left", "h", "-":
				m.recWiz.yearDay--
				if m.recWiz.yearDay < 1 {
					m.recWiz.yearDay = 31
				}
			case "right", "l", "+", "=":
				m.recWiz.yearDay++
				if m.recWiz.yearDay > 31 {
					m.recWiz.yearDay = 1
				}
			case "[":
				m.recWiz.yearMonth--
				if m.recWiz.yearMonth < 1 {
					m.recWiz.yearMonth = 12
				}
			case "]":
				m.recWiz.yearMonth++
				if m.recWiz.yearMonth > 12 {
					m.recWiz.yearMonth = 1
				}
			}
		}
		return m, nil
	}
	return m, nil
}

func (m *Model) toggleRecWeekday(idx int) {
	if m.recWiz.weekdays[idx] {
		count := 0
		for _, on := range m.recWiz.weekdays {
			if on {
				count++
			}
		}
		if count > 1 {
			m.recWiz.weekdays[idx] = false
		}
	} else {
		m.recWiz.weekdays[idx] = true
	}
}

func (m Model) commitAddRecurring() (tea.Model, tea.Cmd) {
	title := strings.TrimSpace(m.input.Value())
	m.input.Blur()
	m.mode = modeList
	if title == "" {
		return m, nil
	}
	finalText := title
	if markdown.ExtractRecurrenceRule(title) == "" {
		finalText = markdown.BuildCompactRecurringTask(title, m.recWiz.compactRule(), markdown.TodayISO())
	}
	return m, m.queueOp(docRecurring, markdown.Op{
		Kind:    markdown.OpAdd,
		Target:  markdown.TaskRef{Section: m.addSection},
		NewText: finalText,
	}, "", "")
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
			after := m.addAfter
			m.addAfter = nil
			if val != "" {
				return m, m.queueOp(m.addDocKey, markdown.Op{
					Kind:    markdown.OpAdd,
					Target:  markdown.TaskRef{Section: m.addSection},
					After:   after,
					NewText: val,
				}, "", "")
			}
		case modeEdit:
			if val != "" {
				return m, m.queueOp(m.editDocKey, markdown.Op{
					Kind:    markdown.OpEdit,
					Target:  m.editTarget,
					NewText: val,
				}, "", "")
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
		vis := m.visibleRows()
		m.mode = modeList
		if len(vis) > 0 && m.cursor < len(vis) {
			row := vis[m.cursor]
			if row.baseTask != nil {
				return m, m.deleteBaseTask(*row.baseTask)
			}
			return m, m.queueOp(row.key, markdown.Op{
				Kind:   markdown.OpDelete,
				Target: row.item.Ref(),
			}, "", "")
		}
	case "n", "N", "esc":
		m.mode = modeList
	}
	return m, nil
}

func renderProgressBar(done, total, width int) string {
	if width < 6 {
		width = 6
	}
	filled := 0
	pct := 0
	if total > 0 {
		pct = (done * 100) / total
		filled = (done * width) / total
	}
	bar := lipgloss.NewStyle().Foreground(colorGreen).Render(strings.Repeat("━", filled)) +
		lipgloss.NewStyle().Foreground(colorBorder).Render(strings.Repeat("━", width-filled))
	return fmt.Sprintf("%s %s", bar, mutedStyle.Render(fmt.Sprintf("%d%%", pct)))
}

func formatTaskDisplay(raw string, done bool, today string) string {
	clean := markdown.CleanTaskTitle(raw)
	due := markdown.ExtractDueDate(raw)
	rec := markdown.ExtractRecurrenceRule(raw)

	var textPart string
	if done {
		textPart = doneStyle.Render(clean)
	} else {
		textPart = normalStyle.Render(clean)
	}

	var badges []string
	if due != "" {
		col := colorAccent
		if !done && due < today {
			col = colorRed
		}
		badges = append(badges, lipgloss.NewStyle().Foreground(col).Render("due:"+due))
	}
	if rec != "" {
		badges = append(badges, lipgloss.NewStyle().Foreground(colorPurple).Render("↻ "+markdown.FormatRecurrenceBadge(rec)))
	}
	if len(badges) > 0 {
		return textPart + "  " + strings.Join(badges, " ")
	}
	return textPart
}

func (m Model) View() string {
	if m.mode == modeSetup {
		return m.viewSetup()
	}
	if m.mode == modeBaseTaskDetail || m.mode == modeAddBaseSubtask || m.mode == modeEditBaseNotes || (m.mode == modeEditBaseTask && m.detailPath != "" && m.detailPath == m.btEditPath) {
		return m.viewBaseTaskDetail()
	}

	var b strings.Builder
	today := markdown.TodayISO()

	// Top statusline
	visAll := m.visibleRows()
	doneCount := 0
	totalCount := len(visAll)
	if m.tab == tabCalendar {
		cur := m.selectedCalDate()
		monthPrefix := cur.Format("2006-01-")
		totalCount = 0
		for dISO, list := range m.calendarEntriesByDate() {
			if !strings.HasPrefix(dISO, monthPrefix) {
				continue
			}
			for _, e := range list {
				totalCount++
				if e.done {
					doneCount++
				}
			}
		}
	} else {
		for _, r := range visAll {
			if r.baseTask != nil {
				if r.baseTask.Estado {
					doneCount++
				}
			} else if r.item.Done {
				doneCount++
			}
		}
	}
	openCount := totalCount - doneCount

	headerLeft := titleStyle.Render("❯ DoDo") + mutedStyle.Render(" · "+m.cfg.Path)
	headerRight := mutedStyle.Render(fmt.Sprintf("%d open · %d done  ", openCount, doneCount)) +
		renderProgressBar(doneCount, totalCount, 14)

	// tmux-style tabs
	tabLabels := []struct {
		id    tabID
		label string
	}{
		{tabHoy, "1:HOY"},
		{tabTareas, "2:TAREAS"},
		{tabCalendar, "3:CAL"},
		{tabRutinas, "4:RUTINAS"},
		{tabRecurrentes, "5:RECURRENTES"},
		{tabTodo, "6:TODO"},
		{tabLog, "7:LOG"},
	}
	var tabParts []string
	for _, tl := range tabLabels {
		if m.tab == tl.id {
			tabParts = append(tabParts, activeTabStyle.Render(tl.label))
		} else {
			tabParts = append(tabParts, inactiveTabStyle.Render(tl.label))
		}
	}

	leftHeaderBlock := headerLeft + "   " + headerRight + "\n" +
		strings.Join(tabParts, "   ") + "\n" +
		mutedStyle.Render(strings.Repeat("─", 72))

	b.WriteString(leftHeaderBlock + "\n")

	if m.tab == tabTareas {
		catLabel := m.btCatFilter
		if catLabel == "" {
			catLabel = "Todas"
		}
		subHdr := mutedStyle.Render("Vista [v]: ") +
			lipgloss.NewStyle().Foreground(colorAccent).Bold(true).Render(m.btViewFilter.label()) +
			mutedStyle.Render("   ·   Categoría [f]: ") +
			lipgloss.NewStyle().Foreground(colorPurple).Bold(true).Render(catLabel)
		if m.filterStr != "" {
			subHdr += mutedStyle.Render("   ·   Buscar: ") + lipgloss.NewStyle().Foreground(colorYellow).Render(m.filterStr)
		}
		b.WriteString(subHdr + "\n")
	}

	if m.tab == tabCalendar {
		b.WriteString(m.viewCalendar())
	} else if m.tab == tabLog {
		lines := strings.Split(strings.ReplaceAll(m.docs[docLog].rawContent, "\r\n", "\n"), "\n")
		shown := 0
		for _, l := range lines {
			l = strings.TrimSpace(l)
			if !strings.HasPrefix(l, "- ") {
				continue
			}
			parts := strings.SplitN(l[2:], " | ", 2)
			if len(parts) == 2 {
				b.WriteString("  " + titleStyle.Render(parts[0]) + "  " + normalStyle.Render(parts[1]) + "\n")
			} else {
				b.WriteString("  " + normalStyle.Render(l[2:]) + "\n")
			}
			shown++
			if shown >= 20 {
				break
			}
		}
		if shown == 0 {
			b.WriteString("\n  " + mutedStyle.Render("— aún no hay registros en _Log.md —") + "\n")
		}
	} else if len(visAll) == 0 {
		if m.syncing {
			b.WriteString("\n  " + mutedStyle.Render("↻ sincronizando con github...") + "\n")
		} else {
			b.WriteString("\n  " + mutedStyle.Render("— sin tareas — pulsa 'a' para añadir") + "\n")
		}
	} else {
		maxRows := 22
		if m.height > 12 {
			maxRows = m.height - 10
		}
		start := 0
		if m.cursor >= maxRows {
			start = m.cursor - maxRows + 1
		}
		end := start + maxRows
		if end > len(visAll) {
			end = len(visAll)
		}

		lastGroup := "\x00"
		for i := start; i < end; i++ {
			r := visAll[i]
			groupKey := string(r.key) + ":" + r.groupTitle
			if groupKey != lastGroup {
				lastGroup = groupKey
				secHeader := lipgloss.NewStyle().Bold(true).Foreground(r.groupColor).Render("# " + strings.ToUpper(r.groupTitle))
				b.WriteString("\n" + secHeader + "\n")
				if r.baseTask != nil {
					b.WriteString(renderBaseTaskTableHeader(m.width) + "\n")
				}
			}

			if r.baseTask != nil {
				b.WriteString(renderBaseTaskTableRow(*r.baseTask, today, m.width, i == m.cursor) + "\n")
				continue
			}

			indentSpaces := len(strings.ReplaceAll(r.item.Indent, "\t", "  "))
			treePrefix := ""
			if indentSpaces >= 2 {
				treePrefix = strings.Repeat(" ", indentSpaces-2) + mutedStyle.Render("├─ ")
			}

			var box string
			if r.key == docRecurring {
				if !markdown.IsTaskDueOrOverdue(r.item.Text, today) {
					box = checkDoneStyle.Render("[✓]")
				} else {
					box = checkRecStyle.Render("[↻]")
				}
			} else if r.item.Done {
				box = checkDoneStyle.Render("[✓]")
			} else {
				box = checkOpenStyle.Render("[ ]")
			}

			foldBadge := ""
			if r.childTotal > 0 {
				arrow := "▾"
				if r.isCollapsed {
					arrow = "▸"
				}
				foldBadge = " " + lipgloss.NewStyle().Foreground(colorCyan).Render(fmt.Sprintf("[%s %d/%d]", arrow, r.childDone, r.childTotal))
			}

			var linkedBT *markdown.BaseTask
			var linkedSubText string
			if r.key == docTodo {
				if pBT, _ := m.findLinkedBaseSubtask(r.item.Text); pBT != nil {
					linkedBT = pBT
					_, linkedSubText, _ = markdown.ParseLinkedSubtask(r.item.Text)
				} else {
					linkedBT = m.findLinkedBaseTask(r.item.Text)
				}
			}

			content := formatTaskDisplay(r.item.Text, r.item.Done, today)
			linkedBadge := ""
			if linkedBT != nil {
				if linkedSubText != "" {
					if r.item.Done {
						content = doneStyle.Render(linkedSubText)
					} else {
						content = normalStyle.Render(linkedSubText)
					}
					linkedBadge = " " + lipgloss.NewStyle().Foreground(colorOrange).Render("◆ "+linkedBT.Name) +
						" " + mutedStyle.Render("[z nota]")
				} else {
					if !r.item.Done {
						content = lipgloss.NewStyle().Foreground(colorOrange).Bold(true).Render("◆ " + markdown.CleanTaskTitle(r.item.Text))
					}
					linkedBadge = " " + lipgloss.NewStyle().Foreground(colorOrange).Render("[z nota]")
				}
			}

			if i == m.cursor {
				titleTxt := markdown.CleanTaskTitle(r.item.Text)
				if linkedBT != nil {
					if linkedSubText != "" {
						titleTxt = linkedSubText + " ◆ " + linkedBT.Name + " [z nota]"
					} else {
						titleTxt = "◆ " + titleTxt + " [z nota]"
					}
				}
				raw := fmt.Sprintf("▶ %s%s %s", strings.Repeat(" ", indentSpaces), box, titleTxt)
				if r.childTotal > 0 {
					arrow := "▾"
					if r.isCollapsed {
						arrow = "▸"
					}
					raw += fmt.Sprintf(" [%s %d/%d]", arrow, r.childDone, r.childTotal)
				}
				b.WriteString(selectedStyle.Render(raw) + "\n")
			} else {
				b.WriteString(fmt.Sprintf("  %s%s %s%s%s\n", treePrefix, box, content, linkedBadge, foldBadge))
			}
		}
	}

	// Contextual prompt
	b.WriteString("\n")
	switch m.mode {
	case modeAddRecurring:
		b.WriteString(m.viewAddRecurring() + "\n")
	case modeAddBaseTask, modeEditBaseTask:
		b.WriteString(m.viewBaseTaskForm() + "\n")
	case modeAdd:
		if m.addAfter != nil {
			b.WriteString(titleStyle.Render(fmt.Sprintf("❯ Subtarea de [%s]: ", markdown.CleanTaskTitle(m.addAfter.Text))) + m.input.View() + "\n")
		} else {
			b.WriteString(titleStyle.Render(fmt.Sprintf("❯ Añadir en [%s/%s]: ", m.addDocKey, m.addSection)) + m.input.View() + "\n")
		}
	case modeEdit:
		b.WriteString(titleStyle.Render("❯ Editar: ") + m.input.View() + "\n")
	case modeFilter:
		b.WriteString(titleStyle.Render("❯ /") + m.input.View() + "\n")
	case modeConfirmDelete:
		if len(visAll) > 0 && m.cursor < len(visAll) {
			if visAll[m.cursor].baseTask != nil {
				b.WriteString(errStyle.Render(fmt.Sprintf("¿Eliminar nota %q? (y/n)", visAll[m.cursor].baseTask.Name+".md")) + "\n")
			} else {
				b.WriteString(errStyle.Render(fmt.Sprintf("¿Eliminar %q? (y/n)", markdown.CleanTaskTitle(visAll[m.cursor].item.Text))) + "\n")
			}
		}
	}

	// Sync status
	if m.statusErr != "" {
		b.WriteString(errStyle.Render("✗ "+m.statusErr) + "\n")
	} else if m.syncing {
		b.WriteString(lipgloss.NewStyle().Foreground(colorYellow).Render("↻ "+m.statusInfo) + "\n")
	} else if !m.lastSynced.IsZero() {
		b.WriteString(okStyle.Render("● "+m.statusInfo+" "+m.lastSynced.Format("15:04:05")) + "\n")
	} else {
		b.WriteString(mutedStyle.Render("○ Listo") + "\n")
	}

	if m.tab == tabCalendar {
		b.WriteString(mutedStyle.Render("1-7 vistas · ←→↑↓/hjkl día · [/] mes · g hoy · J/K tarea · space marcar · enter/z abrir nota · q salir"))
	} else if m.tab == tabTareas {
		b.WriteString(mutedStyle.Render("1-7 vistas · j/k nav · v vista · f cat · space marcar · t →Hoy · enter/z detalle · a nueva · e editar · d borrar · / buscar · q salir"))
	} else {
		b.WriteString(mutedStyle.Render("1-7 vistas · j/k nav · J/K orden · m mover · space marcar · a añadir · s sub · z plegar/detalle · o ocultar · >/< indent · e editar · d borrar · q salir"))
	}
	return "\n" + b.String() + "\n"
}

func (m Model) viewAddRecurring() string {
	var b strings.Builder
	b.WriteString(titleStyle.Render("❯ Nueva tarea recurrente (_Recurrentes.md)") + "\n\n")

	prefix := func(step int) string {
		if m.recWiz.focus == step {
			return lipgloss.NewStyle().Foreground(colorAccent).Bold(true).Render("▶ ")
		}
		return "  "
	}

	// Row 0: Title
	b.WriteString(prefix(0) + mutedStyle.Render("Nombre: ") + m.input.View() + "\n")

	// Row 1: Kind
	kinds := []string{"SEMANAL", "MENSUAL", "CADA N DÍAS", "ANUAL"}
	var kindParts []string
	for i, name := range kinds {
		if recKind(i) == m.recWiz.kind {
			kindParts = append(kindParts, lipgloss.NewStyle().Foreground(colorPurple).Bold(true).Render("["+name+"]"))
		} else {
			kindParts = append(kindParts, mutedStyle.Render(" "+name+" "))
		}
	}
	b.WriteString(prefix(1) + mutedStyle.Render("Tipo:   ") + strings.Join(kindParts, " ") + "\n")

	// Row 2: Detail
	var detail string
	switch m.recWiz.kind {
	case recWeekly:
		var days []string
		for i, lbl := range weekdayLabels {
			txt := " " + lbl + " "
			if m.recWiz.weekdays[i] {
				txt = "[" + lbl + "]"
			}
			st := mutedStyle
			if m.recWiz.weekdays[i] {
				st = lipgloss.NewStyle().Foreground(colorAccent).Bold(true)
			}
			if m.recWiz.focus == 2 && m.recWiz.dayCursor == i {
				st = st.Background(colorSurface).Underline(true)
			}
			days = append(days, st.Render(txt))
		}
		detail = strings.Join(days, " ") + mutedStyle.Render("  (←/→ + space o 1-7)")
	case recMonthly:
		if m.recWiz.monthLast {
			detail = lipgloss.NewStyle().Foreground(colorAccent).Bold(true).Render("[Último día del mes]") +
				mutedStyle.Render("  (u cambiar · ←/→ día)")
		} else {
			detail = lipgloss.NewStyle().Foreground(colorAccent).Bold(true).Render(fmt.Sprintf("[Día %d de cada mes]", m.recWiz.monthDay)) +
				mutedStyle.Render("  (←/→ ajustar · u último día)")
		}
	case recInterval:
		detail = lipgloss.NewStyle().Foreground(colorAccent).Bold(true).Render(fmt.Sprintf("[Cada %d días]", m.recWiz.intervalDays)) +
			mutedStyle.Render("  (←/→ o -/+ ajustar)")
	case recYearly:
		detail = lipgloss.NewStyle().Foreground(colorAccent).Bold(true).Render(fmt.Sprintf("[%02d/%02d cada año]", m.recWiz.yearDay, m.recWiz.yearMonth)) +
			mutedStyle.Render("  (←/→ día · [/] mes)")
	}
	b.WriteString(prefix(2) + mutedStyle.Render("Regla:  ") + detail + "\n")

	rule := m.recWiz.compactRule()
	nextDue := markdown.ComputeNextDueDateWithToday("@"+rule, markdown.TodayISO(), true)
	b.WriteString("\n" + mutedStyle.Render("  Token: ") +
		lipgloss.NewStyle().Foreground(colorPurple).Render("@"+rule) + " " +
		lipgloss.NewStyle().Foreground(colorAccent).Render("@"+nextDue) +
		mutedStyle.Render("  (Tab cambiar · Enter guardar · Esc cancelar)"))

	return boxStyle.Render(b.String())
}

func (m Model) viewSetup() string {
	var b strings.Builder
	b.WriteString(titleStyle.Render("❯ config.json — Obsidian ToDo (GitHub API)") + "\n")
	b.WriteString(mutedStyle.Render("Guardado localmente en ~/.config/obsidian-todo/config.json (0600)") + "\n\n")

	names := []string{"owner ", "repo  ", "branch", "path  ", "token "}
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
