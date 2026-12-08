package markdown

import (
	"fmt"
	"path"
	"regexp"
	"sort"
	"strings"
	"time"
)

// BaseTask represents an Obsidian Bases long-term task note in Archivos/Tareas/*.md.
type BaseTask struct {
	Path           string
	Name           string
	SHA            string
	RawContent     string
	Fecha          string
	FechaDate      string
	CategoriaRaw   string
	CategoriaLabel string
	IsMuia         bool
	Subcategoria   string
	Estado         bool
	NotesBody      string
	Subtasks       []TaskItem
}

// BaseTaskPatch specifies optional YAML frontmatter updates for a BaseTask note.
type BaseTaskPatch struct {
	Estado       *bool
	Fecha        *string
	Categoria    *string
	Subcategoria *string
}

var (
	isoDatePrefixRe   = regexp.MustCompile(`(\d{4}-\d{2}-\d{2})`)
	subtareasHeaderRe = regexp.MustCompile(`(?im)^#\s+Subtareas\s*$`)
	notasHeaderRe     = regexp.MustCompile(`(?im)^#\s+Notas\s*$`)
)

func unquoteYAMLValue(v string) string {
	s := strings.TrimSpace(v)
	if len(s) >= 2 {
		if (s[0] == '"' && s[len(s)-1] == '"') || (s[0] == '\'' && s[len(s)-1] == '\'') {
			inner := s[1 : len(s)-1]
			if s[0] == '"' {
				inner = strings.ReplaceAll(inner, `\"`, `"`)
				inner = strings.ReplaceAll(inner, `\\`, `\`)
			}
			return inner
		}
	}
	return s
}

func formatYAMLString(v string) string {
	s := strings.TrimSpace(v)
	if s == "" {
		return ""
	}
	needsQuote := strings.Contains(s, "[[") ||
		strings.Contains(s, "]]") ||
		strings.ContainsAny(s, ":#{}[]&*!|>'\"%@`")
	if needsQuote {
		escaped := strings.ReplaceAll(s, `\`, `\\`)
		escaped = strings.ReplaceAll(escaped, `"`, `\"`)
		return `"` + escaped + `"`
	}
	return s
}

func cleanCategoriaLabel(raw string) string {
	s := strings.TrimSpace(raw)
	if strings.HasPrefix(s, "[[") && strings.HasSuffix(s, "]]") {
		s = s[2 : len(s)-2]
	}
	if pipeIdx := strings.Index(s, "|"); pipeIdx >= 0 {
		s = s[pipeIdx+1:]
	}
	s = strings.TrimSpace(s)
	if strings.HasSuffix(strings.ToLower(s), ".base") {
		s = s[:len(s)-len(".base")]
	}
	return strings.TrimSpace(s)
}

func normalizeFMKey(k string) string {
	s := strings.ToLower(strings.TrimSpace(k))
	s = strings.ReplaceAll(s, "í", "i")
	s = strings.ReplaceAll(s, "á", "a")
	s = strings.ReplaceAll(s, "é", "e")
	s = strings.ReplaceAll(s, "ó", "o")
	s = strings.ReplaceAll(s, "ú", "u")
	return s
}

// splitFrontmatter splits rawContent into (hasFM, fmBody, afterFM, lineEnding).
// afterFM is the exact byte slice after the closing "---" line (including its trailing newline if present).
func splitFrontmatter(rawContent string) (bool, string, string, string) {
	lineEnding := "\n"
	if strings.Contains(rawContent, "\r\n") {
		lineEnding = "\r\n"
	}

	var rest string
	switch {
	case strings.HasPrefix(rawContent, "---\r\n"):
		rest = rawContent[5:]
	case strings.HasPrefix(rawContent, "---\n"):
		rest = rawContent[4:]
	default:
		return false, "", rawContent, lineEnding
	}

	// Scan line-by-line to find the closing "---" line while preserving exact byte offsets.
	offset := 0
	for offset <= len(rest) {
		nlIdx := strings.IndexByte(rest[offset:], '\n')
		var line string
		var nextOffset int
		if nlIdx < 0 {
			line = rest[offset:]
			nextOffset = len(rest)
		} else {
			line = rest[offset : offset+nlIdx]
			nextOffset = offset + nlIdx + 1
		}
		trimmed := strings.TrimRight(line, "\r")
		if strings.TrimSpace(trimmed) == "---" {
			fmBody := rest[:offset]
			// Trim a single trailing line ending from fmBody so lines split cleanly.
			fmBody = strings.TrimSuffix(fmBody, "\r\n")
			fmBody = strings.TrimSuffix(fmBody, "\n")
			afterFM := rest[nextOffset:]
			return true, fmBody, afterFM, lineEnding
		}
		if nlIdx < 0 {
			break
		}
		offset = nextOffset
	}
	return false, "", rawContent, lineEnding
}

// ParseBaseTask parses an Obsidian Bases task note into a structured BaseTask.
func ParseBaseTask(filePath, sha, rawContent string) BaseTask {
	cleanPath := strings.ReplaceAll(filePath, "\\", "/")
	base := path.Base(cleanPath)
	name := base
	if strings.HasSuffix(strings.ToLower(name), ".md") {
		name = name[:len(name)-3]
	}

	bt := BaseTask{
		Path:       filePath,
		Name:       name,
		SHA:        sha,
		RawContent: rawContent,
	}

	hasFM, fmBody, afterFM, _ := splitFrontmatter(rawContent)
	if hasFM {
		lines := strings.Split(strings.ReplaceAll(fmBody, "\r\n", "\n"), "\n")
		for _, line := range lines {
			colonIdx := strings.IndexByte(line, ':')
			if colonIdx <= 0 {
				continue
			}
			key := normalizeFMKey(line[:colonIdx])
			val := unquoteYAMLValue(line[colonIdx+1:])
			switch key {
			case "fecha":
				bt.Fecha = val
				if m := isoDatePrefixRe.FindStringSubmatch(val); m != nil {
					bt.FechaDate = m[1]
				}
			case "categoria":
				bt.CategoriaRaw = val
				bt.CategoriaLabel = cleanCategoriaLabel(val)
				bt.IsMuia = strings.EqualFold(bt.CategoriaLabel, "muia")
			case "subcategoria":
				bt.Subcategoria = val
			case "estado":
				bt.Estado = strings.EqualFold(val, "true")
			}
		}
	}

	// Extract NotesBody (between frontmatter and # Subtareas, trimmed)
	bodyNorm := strings.ReplaceAll(afterFM, "\r\n", "\n")
	notesSection := bodyNorm
	if loc := subtareasHeaderRe.FindStringIndex(bodyNorm); loc != nil {
		notesSection = bodyNorm[:loc[0]]
	}
	notesSection = strings.TrimSpace(notesSection)
	// Strip a leading "# Notas" heading if present so NotesBody holds the actual note content.
	if loc := notasHeaderRe.FindStringIndex(notesSection); loc != nil && loc[0] == 0 {
		notesSection = strings.TrimSpace(notesSection[loc[1]:])
	}
	bt.NotesBody = notesSection

	// Parse subtasks via Document.Tasks(), excluding single-dot "." placeholder
	allTasks := Parse(rawContent).Tasks()
	subtasks := make([]TaskItem, 0, len(allTasks))
	for _, t := range allTasks {
		if strings.TrimSpace(t.Text) == "." {
			continue
		}
		subtasks = append(subtasks, t)
	}
	bt.Subtasks = subtasks

	return bt
}

// UpdateBaseTaskFrontmatter losslessly updates only the patched YAML frontmatter fields,
// preserving all other frontmatter keys (e.g. Tipo: "[[TAREAS.base]]") and the entire
// markdown body (# Notas, tables, links, # Subtareas) byte-for-byte.
func UpdateBaseTaskFrontmatter(rawContent string, patch BaseTaskPatch) string {
	hasFM, fmBody, afterFM, lineEnding := splitFrontmatter(rawContent)

	type desiredField struct {
		normKey      string
		canonicalKey string
		formattedVal string
	}
	desired := make([]desiredField, 0, 4)
	if patch.Fecha != nil {
		desired = append(desired, desiredField{
			normKey:      "fecha",
			canonicalKey: "Fecha",
			formattedVal: strings.TrimSpace(*patch.Fecha),
		})
	}
	if patch.Categoria != nil {
		desired = append(desired, desiredField{
			normKey:      "categoria",
			canonicalKey: "Categoría",
			formattedVal: formatYAMLString(*patch.Categoria),
		})
	}
	if patch.Subcategoria != nil {
		desired = append(desired, desiredField{
			normKey:      "subcategoria",
			canonicalKey: "Subcategoría",
			formattedVal: formatYAMLString(*patch.Subcategoria),
		})
	}
	if patch.Estado != nil {
		v := "false"
		if *patch.Estado {
			v = "true"
		}
		desired = append(desired, desiredField{
			normKey:      "estado",
			canonicalKey: "Estado",
			formattedVal: v,
		})
	}

	if len(desired) == 0 {
		return rawContent
	}

	formatLine := func(key, val string) string {
		if val == "" {
			return key + ":"
		}
		return key + ": " + val
	}

	if !hasFM {
		fmLines := make([]string, 0, len(desired)+1)
		for _, d := range desired {
			fmLines = append(fmLines, formatLine(d.canonicalKey, d.formattedVal))
		}
		fmLines = append(fmLines, `Tipo: "[[TAREAS.base]]"`)
		return "---" + lineEnding + strings.Join(fmLines, lineEnding) + lineEnding + "---" + lineEnding + rawContent
	}

	fmNorm := strings.ReplaceAll(fmBody, "\r\n", "\n")
	var fmLines []string
	if fmNorm != "" {
		fmLines = strings.Split(fmNorm, "\n")
	}

	desiredByKey := make(map[string]desiredField, len(desired))
	for _, d := range desired {
		desiredByKey[d.normKey] = d
	}
	seen := make(map[string]bool, len(desired))

	for i, line := range fmLines {
		colonIdx := strings.IndexByte(line, ':')
		if colonIdx <= 0 {
			continue
		}
		origKey := strings.TrimSpace(line[:colonIdx])
		nk := normalizeFMKey(origKey)
		if d, ok := desiredByKey[nk]; ok {
			fmLines[i] = formatLine(origKey, d.formattedVal)
			seen[nk] = true
		}
	}

	for _, d := range desired {
		if !seen[d.normKey] {
			fmLines = append(fmLines, formatLine(d.canonicalKey, d.formattedVal))
		}
	}

	// Preserve exact closing delimiter newline behavior:
	// If original rawContent had a newline after closing "---", splitFrontmatter consumed it,
	// so we re-emit "---" + lineEnding + afterFM. If rawContent ended right at "---" with no newline,
	// afterFM is "" and we check if rawContent ended with "---".
	closingSep := lineEnding
	if afterFM == "" && strings.HasSuffix(strings.TrimRight(rawContent, ""), "---") {
		closingSep = ""
	}

	return "---" + lineEnding + strings.Join(fmLines, lineEnding) + lineEnding + "---" + closingSep + afterFM
}

// UpdateBaseTaskNotes replaces the # Notas body while preserving YAML frontmatter
// and the # Subtareas section byte-for-byte.
func UpdateBaseTaskNotes(rawContent, newNotes string) string {
	hasFM, fmBody, afterFM, lineEnding := splitFrontmatter(rawContent)

	fmPrefix := ""
	if hasFM {
		if fmBody != "" {
			fmPrefix = "---" + lineEnding + fmBody + lineEnding + "---" + lineEnding
		} else {
			fmPrefix = "---" + lineEnding + "---" + lineEnding
		}
	}

	subtareasTail := ""
	normAfter := strings.ReplaceAll(afterFM, "\r\n", "\n")
	lines := strings.Split(normAfter, "\n")
	subIdx := -1
	subtareasRe := regexp.MustCompile(`(?i)^#{1,6}\s+subtareas\s*$`)
	for i, l := range lines {
		if subtareasRe.MatchString(strings.TrimSpace(l)) {
			subIdx = i
			break
		}
	}
	if subIdx >= 0 {
		subtareasTail = strings.Join(lines[subIdx:], lineEnding)
	}

	trimmedNotes := strings.TrimSpace(strings.ReplaceAll(newNotes, "\r\n", "\n"))
	var notesBlock string
	if trimmedNotes == "" {
		notesBlock = "# Notas" + lineEnding
	} else if strings.HasPrefix(trimmedNotes, "#") {
		notesBlock = strings.ReplaceAll(trimmedNotes, "\n", lineEnding) + lineEnding
	} else {
		notesBlock = "# Notas" + lineEnding + lineEnding + strings.ReplaceAll(trimmedNotes, "\n", lineEnding) + lineEnding
	}

	if subtareasTail != "" {
		return fmPrefix + notesBlock + lineEnding + subtareasTail
	}
	return fmPrefix + notesBlock + lineEnding + "# Subtareas" + lineEnding
}

// CreateBaseTaskContent generates the exact Obsidian Bases task note template.
func CreateBaseTaskContent(fecha, categoria, subcategoria string) string {
	formatLine := func(key, val string) string {
		if val == "" {
			return key + ":"
		}
		return key + ": " + val
	}
	lines := []string{
		"---",
		formatLine("Fecha", strings.TrimSpace(fecha)),
		formatLine("Categoría", formatYAMLString(categoria)),
		formatLine("Subcategoría", formatYAMLString(subcategoria)),
		"Estado: false",
		`Tipo: "[[TAREAS.base]]"`,
		"---",
		"# Notas",
		"",
		"",
		"# Subtareas",
		"",
	}
	return strings.Join(lines, "\n")
}

// DaysUntilDate returns the number of days from todayStr to fechaDate (both YYYY-MM-DD).
// Negative values mean overdue, 0 means today, positive means in the future.
func DaysUntilDate(fechaDate, todayStr string) (int, bool) {
	if fechaDate == "" || todayStr == "" {
		return 0, false
	}
	target, err1 := time.Parse("2006-01-02", fechaDate)
	today, err2 := time.Parse("2006-01-02", todayStr)
	if err1 != nil || err2 != nil {
		return 0, false
	}
	days := int(target.Sub(today) / (24 * time.Hour))
	return days, true
}

// IsUpcomingWithin7Days returns true if the BaseTask is open, has a date, and is due within 7 days (or overdue).
func IsUpcomingWithin7Days(t BaseTask, todayStr string) bool {
	if t.Estado || t.FechaDate == "" {
		return false
	}
	days, ok := DaysUntilDate(t.FechaDate, todayStr)
	return ok && days <= 7
}

// FormatDateDMY converts "YYYY-MM-DD" (or "YYYY-MM-DDTHH:MM:SS") to "DD-MM-YYYY" for display.
func FormatDateDMY(iso string) string {
	s := strings.TrimSpace(iso)
	if len(s) >= 10 && s[4] == '-' && s[7] == '-' {
		return s[8:10] + "-" + s[5:7] + "-" + s[0:4]
	}
	return s
}

// NormalizeInputDateToISO accepts "DD-MM-YYYY", "DD/MM/YYYY", or "YYYY-MM-DD" (with optional time suffix)
// and returns ISO "YYYY-MM-DD" (preserving any time suffix) for Obsidian YAML frontmatter compatibility.
func NormalizeInputDateToISO(input string) string {
	s := strings.TrimSpace(input)
	if s == "" {
		return ""
	}
	datePart := s
	suffix := ""
	if idx := strings.IndexAny(s, "T "); idx >= 0 {
		datePart = s[:idx]
		suffix = s[idx:]
	}
	norm := strings.ReplaceAll(datePart, "/", "-")
	parts := strings.Split(norm, "-")
	if len(parts) == 3 {
		// DD-MM-YYYY -> YYYY-MM-DD
		if len(parts[0]) <= 2 && len(parts[1]) <= 2 && len(parts[2]) == 4 {
			d := parts[0]
			if len(d) == 1 {
				d = "0" + d
			}
			m := parts[1]
			if len(m) == 1 {
				m = "0" + m
			}
			return parts[2] + "-" + m + "-" + d + suffix
		}
		// Already YYYY-MM-DD
		if len(parts[0]) == 4 {
			return norm + suffix
		}
	}
	return s
}

// FormatCountdown returns a human-readable Spanish countdown badge:
// "vencida Xd", "hoy", "en Xd" (up to 30d), or "DD-MM-YYYY".
func FormatCountdown(fechaDate, todayStr string) string {
	days, ok := DaysUntilDate(fechaDate, todayStr)
	if !ok {
		return FormatDateDMY(fechaDate)
	}
	if days < 0 {
		return fmt.Sprintf("vencida %dd", -days)
	}
	if days == 0 {
		return "hoy"
	}
	if days <= 30 {
		return fmt.Sprintf("en %dd", days)
	}
	return FormatDateDMY(fechaDate)
}

// SortBaseTasks sorts tasks in-place by FechaDate ASC (dated before undated),
// then CategoriaLabel ASC, then Name ASC.
func SortBaseTasks(tasks []BaseTask) {
	sort.SliceStable(tasks, func(i, j int) bool {
		di, dj := tasks[i].FechaDate, tasks[j].FechaDate
		if di != dj {
			if di == "" {
				return false
			}
			if dj == "" {
				return true
			}
			return di < dj
		}
		ci := strings.ToLower(tasks[i].CategoriaLabel)
		cj := strings.ToLower(tasks[j].CategoriaLabel)
		if ci != cj {
			return ci < cj
		}
		return strings.ToLower(tasks[i].Name) < strings.ToLower(tasks[j].Name)
	})
}

var linkedSubtaskRe = regexp.MustCompile(`^\[\[([^\]|]+)(?:\|[^\]]+)?\]\]\s*(?:·|—|-|:)\s*(.+)$`)

// FormatLinkedSubtask formats a BaseTask subtask for inclusion in _ToDo.md
// while preserving an Obsidian wikilink back to the parent BaseTask note.
func FormatLinkedSubtask(baseTaskName, subtaskText string) string {
	return fmt.Sprintf("[[%s]] · %s", strings.TrimSpace(baseTaskName), strings.TrimSpace(subtaskText))
}

// ParseLinkedSubtask extracts (parentBaseTaskName, subtaskText, true) from a
// _ToDo.md task formatted as "[[Parent Task]] · Subtask text".
func ParseLinkedSubtask(rawText string) (string, string, bool) {
	clean := strings.TrimSpace(CleanTaskTitle(rawText))
	m := linkedSubtaskRe.FindStringSubmatch(clean)
	if len(m) != 3 {
		return "", "", false
	}
	parent := strings.TrimSpace(m[1])
	sub := strings.TrimSpace(m[2])
	if parent == "" || sub == "" {
		return "", "", false
	}
	return parent, sub, true
}
