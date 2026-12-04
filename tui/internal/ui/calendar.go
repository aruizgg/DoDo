package ui

import (
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/charmbracelet/bubbles/textinput"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
	"github.com/obsidian-manager/tui/internal/markdown"
)

type calEntry struct {
	kind     string // "base", "recurring", "todo"
	date     string // YYYY-MM-DD
	title    string
	done     bool
	category string
	baseTask *markdown.BaseTask
	taskItem *markdown.TaskItem
}

var spanishMonths = [12]string{
	"ENERO", "FEBRERO", "MARZO", "ABRIL",
	"MAYO", "JUNIO", "JULIO", "AGOSTO",
	"SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE",
}

func calKindOrder(kind string) int {
	switch kind {
	case "base":
		return 0
	case "recurring":
		return 1
	case "todo":
		return 2
	default:
		return 3
	}
}

func sortCalEntries(entries []calEntry) {
	sort.SliceStable(entries, func(i, j int) bool {
		a, b := entries[i], entries[j]
		if a.done != b.done {
			return !a.done
		}
		ka, kb := calKindOrder(a.kind), calKindOrder(b.kind)
		if ka != kb {
			return ka < kb
		}
		return strings.ToLower(a.title) < strings.ToLower(b.title)
	})
}

func (m Model) selectedCalDate() time.Time {
	if m.calDate.IsZero() {
		return time.Now()
	}
	return m.calDate
}

func shiftMonth(t time.Time, deltaMonths int) time.Time {
	year, month, day := t.Date()
	firstOfTarget := time.Date(year, month+time.Month(deltaMonths), 1, 12, 0, 0, 0, t.Location())
	lastDay := time.Date(firstOfTarget.Year(), firstOfTarget.Month()+1, 0, 12, 0, 0, 0, t.Location()).Day()
	if day > lastDay {
		day = lastDay
	}
	return time.Date(firstOfTarget.Year(), firstOfTarget.Month(), day, 12, 0, 0, 0, t.Location())
}

func (m Model) calendarEntriesByDate() map[string][]calEntry {
	byDate := make(map[string][]calEntry)

	for _, bt := range m.baseTasks {
		if bt.FechaDate == "" {
			continue
		}
		btCopy := bt
		cat := bt.CategoriaLabel
		if cat == "" {
			cat = "Tarea"
		}
		byDate[bt.FechaDate] = append(byDate[bt.FechaDate], calEntry{
			kind:     "base",
			date:     bt.FechaDate,
			title:    bt.Name,
			done:     bt.Estado,
			category: cat,
			baseTask: &btCopy,
		})
	}

	if d, ok := m.docs[docRecurring]; ok && d != nil && d.doc != nil {
		for _, t := range d.doc.Tasks() {
			due := markdown.ExtractDueDate(t.Text)
			if due == "" {
				continue
			}
			tCopy := t
			byDate[due] = append(byDate[due], calEntry{
				kind:     "recurring",
				date:     due,
				title:    markdown.CleanTaskTitle(t.Text),
				done:     t.Done,
				category: "Recurrente",
				taskItem: &tCopy,
			})
		}
	}

	if d, ok := m.docs[docTodo]; ok && d != nil && d.doc != nil {
		for _, t := range d.doc.Tasks() {
			due := markdown.ExtractDueDate(t.Text)
			if due == "" {
				continue
			}
			tCopy := t
			cat := t.Section
			if cat == "" {
				cat = "ToDo"
			}
			byDate[due] = append(byDate[due], calEntry{
				kind:     "todo",
				date:     due,
				title:    markdown.CleanTaskTitle(t.Text),
				done:     t.Done,
				category: cat,
				taskItem: &tCopy,
			})
		}
	}

	for dateKey := range byDate {
		sortCalEntries(byDate[dateKey])
	}
	return byDate
}

func (m Model) updateCalendar(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	cur := m.selectedCalDate()
	byDate := m.calendarEntriesByDate()
	dayEntries := byDate[cur.Format("2006-01-02")]

	if m.calTaskCursor >= len(dayEntries) && len(dayEntries) > 0 {
		m.calTaskCursor = len(dayEntries) - 1
	}
	if m.calTaskCursor < 0 {
		m.calTaskCursor = 0
	}

	switch msg.String() {
	case "q":
		return m, tea.Quit
	case "1":
		m.tab = tabHoy
		m.cursor = 0
		return m, nil
	case "2":
		m.tab = tabTareas
		m.cursor = 0
		return m, nil
	case "3":
		m.tab = tabCalendar
		return m, nil
	case "4":
		m.tab = tabRutinas
		m.cursor = 0
		return m, nil
	case "5":
		m.tab = tabRecurrentes
		m.cursor = 0
		return m, nil
	case "6":
		m.tab = tabTodo
		m.cursor = 0
		return m, nil
	case "7":
		m.tab = tabLog
		m.cursor = 0
		return m, nil
	case "tab":
		m.tab = (m.tab + 1) % 7
		m.cursor = 0
		return m, nil
	case "shift+tab":
		m.tab = (m.tab + 6) % 7
		m.cursor = 0
		return m, nil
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
		return m, nil
	case "c":
		m.initSetupInputs(m.cfg)
		m.mode = modeSetup
		return m, textinput.Blink

	// Calendar day/week/month navigation
	case "h", "left":
		m.calDate = cur.AddDate(0, 0, -1)
		m.calTaskCursor = 0
		return m, nil
	case "l", "right":
		m.calDate = cur.AddDate(0, 0, 1)
		m.calTaskCursor = 0
		return m, nil
	case "k", "up":
		m.calDate = cur.AddDate(0, 0, -7)
		m.calTaskCursor = 0
		return m, nil
	case "j", "down":
		m.calDate = cur.AddDate(0, 0, 7)
		m.calTaskCursor = 0
		return m, nil
	case "[", "p":
		m.calDate = shiftMonth(cur, -1)
		m.calTaskCursor = 0
		return m, nil
	case "]", "n":
		m.calDate = shiftMonth(cur, 1)
		m.calTaskCursor = 0
		return m, nil
	case "g":
		m.calDate = time.Now()
		m.calTaskCursor = 0
		return m, nil

	// Agenda task cursor
	case "J":
		if len(dayEntries) > 0 && m.calTaskCursor < len(dayEntries)-1 {
			m.calTaskCursor++
		}
		return m, nil
	case "K":
		if m.calTaskCursor > 0 {
			m.calTaskCursor--
		}
		return m, nil

	// Toggle selected task on calDate
	case " ":
		if len(dayEntries) == 0 || m.calTaskCursor >= len(dayEntries) {
			return m, nil
		}
		entry := dayEntries[m.calTaskCursor]
		switch entry.kind {
		case "base":
			if entry.baseTask != nil {
				return m, m.toggleBaseTaskEstado(*entry.baseTask)
			}
		case "recurring":
			if entry.taskItem != nil {
				today := markdown.TodayISO()
				if !entry.taskItem.Done {
					cleanTitle := markdown.CleanTaskTitle(entry.taskItem.Text)
					if !markdown.IsTaskDueOrOverdue(entry.taskItem.Text, today) {
						revertedText := markdown.RevertTaskDueToToday(entry.taskItem.Text, today)
						toast := fmt.Sprintf("↺ %s → devuelta a Hoy", cleanTitle)
						return m, m.queueOp(docRecurring, markdown.Op{
							Kind:    markdown.OpEdit,
							Target:  entry.taskItem.Ref(),
							NewText: revertedText,
						}, "", toast)
					}
					nextText, nextDue := markdown.RescheduleTaskText(entry.taskItem.Text, today)
					logEntry := fmt.Sprintf("- %s | recurrente: %s (próxima: %s)", today, cleanTitle, nextDue)
					toast := fmt.Sprintf("✓ %s → próxima: %s", cleanTitle, nextDue)
					return m, m.queueOp(docRecurring, markdown.Op{
						Kind:    markdown.OpEdit,
						Target:  entry.taskItem.Ref(),
						NewText: nextText,
					}, logEntry, toast)
				}
				return m, m.queueOp(docRecurring, markdown.Op{
					Kind:   markdown.OpToggle,
					Target: entry.taskItem.Ref(),
					Done:   !entry.taskItem.Done,
				}, "", "")
			}
		case "todo":
			if entry.taskItem != nil {
				return m, m.queueOp(docTodo, markdown.Op{
					Kind:   markdown.OpToggle,
					Target: entry.taskItem.Ref(),
					Done:   !entry.taskItem.Done,
				}, "", "")
			}
		}
		return m, nil

	// Open BaseTask detail directly
	case "enter", "z":
		if len(dayEntries) > 0 && m.calTaskCursor < len(dayEntries) {
			entry := dayEntries[m.calTaskCursor]
			if entry.baseTask != nil {
				m.detailPath = entry.baseTask.Path
				m.detailCursor = 0
				m.mode = modeBaseTaskDetail
				return m, nil
			}
			if entry.kind == "todo" && entry.taskItem != nil {
				if linked := m.findLinkedBaseTask(entry.taskItem.Text); linked != nil {
					m.detailPath = linked.Path
					m.detailCursor = 0
					m.mode = modeBaseTaskDetail
					return m, nil
				}
			}
		}
		return m, nil
	}

	return m, nil
}

func calDayMarkerColor(entries []calEntry, dayISO, today string) (lipgloss.Color, bool) {
	if len(entries) == 0 {
		return "", false
	}
	hasOpen := false
	hasOpenOverdue := false
	hasOpenNonRec := false
	for _, e := range entries {
		if !e.done {
			hasOpen = true
			if dayISO < today {
				hasOpenOverdue = true
			}
			if e.kind != "recurring" {
				hasOpenNonRec = true
			}
		}
	}
	if hasOpenOverdue {
		return colorRed, true
	}
	if hasOpen {
		if hasOpenNonRec {
			return colorOrange, true
		}
		return colorPurple, true
	}
	return colorGreen, true
}

func (m Model) viewCalendar() string {
	var b strings.Builder

	cur := m.selectedCalDate()
	year, month, selDay := cur.Date()
	selISO := cur.Format("2006-01-02")
	today := markdown.TodayISO()
	byDate := m.calendarEntriesByDate()

	// Month header: ◀  DICIEMBRE 2026  ▶
	monthTitle := fmt.Sprintf("◀  %s %d  ▶", spanishMonths[month-1], year)
	b.WriteString("\n  " + titleStyle.Render(monthTitle) + "\n\n")

	// Weekday header (Monday-first)
	var hdrCols []string
	for _, lbl := range weekdayLabels {
		hdrCols = append(hdrCols, fmt.Sprintf("  %s ", lbl))
	}
	b.WriteString("  " + mutedStyle.Render(strings.Join(hdrCols, " ")) + "\n")
	b.WriteString("  " + lipgloss.NewStyle().Foreground(colorBorder).Render(strings.Repeat("─", 34)) + "\n")

	firstDay := time.Date(year, month, 1, 12, 0, 0, 0, cur.Location())
	// Monday = 0 .. Sunday = 6
	startOffset := (int(firstDay.Weekday()) + 6) % 7
	daysInMonth := time.Date(year, month+1, 0, 12, 0, 0, 0, cur.Location()).Day()

	calSelStyle := lipgloss.NewStyle().
		Background(colorAccent).
		Foreground(lipgloss.Color("#1a1b26")).
		Bold(true)
	calTodayStyle := lipgloss.NewStyle().
		Foreground(colorAccent).
		Bold(true)

	day := 1
	for week := 0; day <= daysInMonth; week++ {
		var rowCells []string
		for col := 0; col < 7; col++ {
			if (week == 0 && col < startOffset) || day > daysInMonth {
				rowCells = append(rowCells, "    ")
				continue
			}

			dayISO := fmt.Sprintf("%04d-%02d-%02d", year, month, day)
			entries := byDate[dayISO]
			dotCol, hasDot := calDayMarkerColor(entries, dayISO, today)

			isSelected := day == selDay
			isToday := dayISO == today

			numStr := fmt.Sprintf(" %2d", day)
			if isSelected {
				dotChar := " "
				if hasDot {
					dotChar = "•"
				}
				rowCells = append(rowCells, calSelStyle.Render(numStr+dotChar))
			} else {
				var styledNum string
				if isToday {
					styledNum = calTodayStyle.Render(numStr)
				} else if hasDot {
					styledNum = normalStyle.Render(numStr)
				} else {
					styledNum = lipgloss.NewStyle().Foreground(colorSubtle).Render(numStr)
				}

				dotPart := " "
				if hasDot {
					dotPart = lipgloss.NewStyle().Foreground(dotCol).Render("•")
				}
				rowCells = append(rowCells, styledNum+dotPart)
			}
			day++
		}
		b.WriteString("  " + strings.Join(rowCells, " ") + "\n")
	}

	// Agenda for selected day
	dayEntries := byDate[selISO]
	cursor := m.calTaskCursor
	if cursor >= len(dayEntries) && len(dayEntries) > 0 {
		cursor = len(dayEntries) - 1
	}
	if cursor < 0 {
		cursor = 0
	}

	agendaTitle := "# AGENDA · " + selISO
	if selISO == today {
		agendaTitle += " (HOY)"
	}
	b.WriteString("\n" + lipgloss.NewStyle().Bold(true).Foreground(colorAccent).Render(agendaTitle) + "\n")

	if len(dayEntries) > 0 {
		for i, e := range dayEntries {
			b.WriteString(renderCalAgendaRow(e, today, i == cursor) + "\n")
		}
	} else {
		b.WriteString("  " + mutedStyle.Render("— sin tareas para este día —") + "\n")

		// Compact "# ESTE MES" summary (up to 8 dated entries in the viewed month)
		monthPrefix := fmt.Sprintf("%04d-%02d-", year, month)
		var monthEntries []calEntry
		for dISO, list := range byDate {
			if strings.HasPrefix(dISO, monthPrefix) {
				monthEntries = append(monthEntries, list...)
			}
		}
		sort.SliceStable(monthEntries, func(i, j int) bool {
			if monthEntries[i].date != monthEntries[j].date {
				return monthEntries[i].date < monthEntries[j].date
			}
			if monthEntries[i].done != monthEntries[j].done {
				return !monthEntries[i].done
			}
			ki, kj := calKindOrder(monthEntries[i].kind), calKindOrder(monthEntries[j].kind)
			if ki != kj {
				return ki < kj
			}
			return strings.ToLower(monthEntries[i].title) < strings.ToLower(monthEntries[j].title)
		})

		if len(monthEntries) > 0 {
			b.WriteString("\n" + lipgloss.NewStyle().Bold(true).Foreground(colorPurple).Render("# ESTE MES") + "\n")
			limit := len(monthEntries)
			if limit > 8 {
				limit = 8
			}
			for i := 0; i < limit; i++ {
				e := monthEntries[i]
				dayPart := e.date[8:10]
				dayCol := colorAccent
				if !e.done && e.date < today {
					dayCol = colorRed
				} else if e.done {
					dayCol = colorMuted
				}
				box := calEntryBox(e, today)
				titleTxt := normalStyle.Render(e.title)
				if e.done {
					titleTxt = doneStyle.Render(e.title)
				}
				catBadge := ""
				if e.category != "" {
					catBadge = "  " + mutedStyle.Render("["+e.category+"]")
				}
				b.WriteString(fmt.Sprintf("  %s  %s %s%s\n",
					lipgloss.NewStyle().Foreground(dayCol).Bold(!e.done).Render(dayPart),
					box,
					titleTxt,
					catBadge,
				))
			}
			if len(monthEntries) > limit {
				b.WriteString("  " + mutedStyle.Render(fmt.Sprintf("… y %d más este mes", len(monthEntries)-limit)) + "\n")
			}
		}
	}

	return b.String()
}

func calEntryBox(e calEntry, today string) string {
	switch e.kind {
	case "recurring":
		if e.taskItem != nil && !markdown.IsTaskDueOrOverdue(e.taskItem.Text, today) && !e.done {
			return checkDoneStyle.Render("[✓]")
		}
		if e.done {
			return checkDoneStyle.Render("[✓]")
		}
		return checkRecStyle.Render("[↻]")
	default:
		if e.done {
			return checkDoneStyle.Render("[✓]")
		}
		return checkOpenStyle.Render("[ ]")
	}
}

func renderCalAgendaRow(e calEntry, today string, selected bool) string {
	box := calEntryBox(e, today)

	catCol := colorAccent
	switch e.kind {
	case "base":
		if e.baseTask != nil && e.baseTask.IsMuia {
			catCol = colorPurple
		}
	case "recurring":
		catCol = colorPurple
	case "todo":
		catCol = colorYellow
	}
	if e.done {
		catCol = colorMuted
	}

	catBadge := ""
	if e.category != "" {
		catBadge = "  " + lipgloss.NewStyle().Foreground(catCol).Render("["+e.category+"]")
	}
	noteBadge := ""
	if e.kind == "base" {
		noteBadge = " " + lipgloss.NewStyle().Foreground(colorOrange).Render("[z nota]")
	}

	if selected {
		raw := fmt.Sprintf("▶ %s %s", box, e.title)
		if e.category != "" {
			raw += "  [" + e.category + "]"
		}
		if e.kind == "base" {
			raw += " [z nota]"
		}
		return selectedStyle.Render(raw)
	}

	titlePart := normalStyle.Render(e.title)
	if e.done {
		titlePart = doneStyle.Render(e.title)
	}
	return fmt.Sprintf("  %s %s%s%s", box, titlePart, catBadge, noteBadge)
}
