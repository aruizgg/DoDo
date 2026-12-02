package markdown

import (
	"fmt"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var (
	compactDueRe  = regexp.MustCompile(`(?:^|\s)@(\d{4}-\d{2}-\d{2})(?:\s|$)`)
	compactRuleRe = regexp.MustCompile(`(?i)(?:^|\s)@(w:[a-z,]+|m:(?:last|\d{1,2})|every:\d+[dwmy]|y:\d{2}-\d{2})(?:\s|$)`)
	legacyDueRe   = regexp.MustCompile(`📅\s*(\d{4}-\d{2}-\d{2})`)
	legacyRecurRe = regexp.MustCompile(`🔁\s*([^📅✅⏳🛫➕🔺⏫🔼🔽⏬#@]+)`)
	doneDateRe    = regexp.MustCompile(`\s*✅\s*\d{4}-\d{2}-\d{2}`)
	countRe       = regexp.MustCompile(`(?i)every\s+(\d+)\s+(day|days|week|weeks|month|months|year|years|día|días|semana|semanas|mes|meses|año|años)`)
	everyTokenRe  = regexp.MustCompile(`^(\d+)([dwmy])$`)
	fmRe          = regexp.MustCompile(`(?s)^---\r?\n(.*?)\r?\n---`)
	lastRstRe     = regexp.MustCompile(`(?m)^last_reset:\s*(\d{4}-\d{2}-\d{2})\s*$`)
	boldRe        = regexp.MustCompile(`\*\*(.+?)\*\*`)
)

var codeToDow = map[string]time.Weekday{
	"sun": time.Sunday,
	"mon": time.Monday,
	"tue": time.Tuesday,
	"wed": time.Wednesday,
	"thu": time.Thursday,
	"fri": time.Friday,
	"sat": time.Saturday,
}

var codeToES = map[string]string{
	"mon": "Lun",
	"tue": "Mar",
	"wed": "Mié",
	"thu": "Jue",
	"fri": "Vie",
	"sat": "Sáb",
	"sun": "Dom",
}

var legacyWeekdayCode = map[string]string{
	"sunday": "sun", "sun": "sun", "domingo": "sun", "dom": "sun",
	"monday": "mon", "mon": "mon", "lunes": "mon", "lun": "mon",
	"tuesday": "tue", "tue": "tue", "martes": "tue", "mar": "tue",
	"wednesday": "wed", "wed": "wed", "miercoles": "wed", "miércoles": "wed", "mie": "wed",
	"thursday": "thu", "thu": "thu", "jueves": "thu", "jue": "thu",
	"friday": "fri", "fri": "fri", "viernes": "fri", "vie": "fri",
	"saturday": "sat", "sat": "sat", "sabado": "sat", "sábado": "sat", "sab": "sat",
}

func TodayISO() string {
	return time.Now().Format("2006-01-02")
}

func ExtractDueDate(text string) string {
	if m := compactDueRe.FindStringSubmatch(text); m != nil {
		return m[1]
	}
	if m := legacyDueRe.FindStringSubmatch(text); m != nil {
		return m[1]
	}
	return ""
}

func ExtractCompactRule(text string) string {
	if m := compactRuleRe.FindStringSubmatch(text); m != nil {
		return strings.ToLower(m[1])
	}
	return ""
}

func ExtractRecurrenceRule(text string) string {
	if c := ExtractCompactRule(text); c != "" {
		return "@" + c
	}
	if m := legacyRecurRe.FindStringSubmatch(text); m != nil {
		return strings.TrimSpace(m[1])
	}
	return ""
}

func FormatRecurrenceBadge(ruleRaw string) string {
	r := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(ruleRaw)), "@")
	switch {
	case strings.HasPrefix(r, "w:"):
		parts := strings.Split(r[2:], ",")
		labels := make([]string, 0, len(parts))
		for _, p := range parts {
			if es, ok := codeToES[p]; ok {
				labels = append(labels, es)
			} else if p != "" {
				labels = append(labels, p)
			}
		}
		if len(labels) > 0 {
			return strings.Join(labels, ", ")
		}
		return "semanal"
	case strings.HasPrefix(r, "m:"):
		val := r[2:]
		if val == "last" {
			return "fin de mes"
		}
		return "día " + val + "/mes"
	case strings.HasPrefix(r, "every:"):
		return "cada " + r[6:]
	case strings.HasPrefix(r, "y:"):
		parts := strings.Split(r[2:], "-")
		if len(parts) == 2 {
			return parts[1] + "/" + parts[0] + " anual"
		}
	}
	return ruleRaw
}

func IsTaskDueOrOverdue(text, today string) bool {
	due := ExtractDueDate(text)
	if due == "" {
		return true
	}
	return due <= today
}

func IsProximamenteSection(section string) bool {
	s := strings.ToLower(strings.TrimSpace(section))
	return s == "próximamente" || s == "proximamente"
}

func CleanTaskTitle(text string) string {
	s := compactDueRe.ReplaceAllString(text, " ")
	s = compactRuleRe.ReplaceAllString(s, " ")
	s = legacyDueRe.ReplaceAllString(s, " ")
	s = doneDateRe.ReplaceAllString(s, " ")
	s = legacyRecurRe.ReplaceAllString(s, " ")
	s = boldRe.ReplaceAllString(s, "$1")
	return strings.Join(strings.Fields(s), " ")
}

func addMonthsClamped(base time.Time, months, targetDay int, useLast bool) time.Time {
	y, m, _ := base.Date()
	first := time.Date(y, m+time.Month(months), 1, 12, 0, 0, 0, base.Location())
	maxDay := first.AddDate(0, 1, -1).Day()
	d := targetDay
	if useLast || d > maxDay {
		d = maxDay
	}
	if d < 1 {
		d = 1
	}
	return time.Date(first.Year(), first.Month(), d, 12, 0, 0, 0, base.Location())
}

func nextFromCompactRule(rule, todayStr string, includeToday bool) string {
	today, err := time.Parse("2006-01-02", todayStr)
	if err != nil {
		today = time.Now()
	}

	switch {
	case strings.HasPrefix(rule, "w:"):
		allowed := map[time.Weekday]bool{}
		for _, c := range strings.Split(rule[2:], ",") {
			if dow, ok := codeToDow[c]; ok {
				allowed[dow] = true
			}
		}
		if len(allowed) == 0 {
			return today.AddDate(0, 0, 7).Format("2006-01-02")
		}
		start := 1
		if includeToday {
			start = 0
		}
		for offset := start; offset <= 7; offset++ {
			cand := today.AddDate(0, 0, offset)
			if allowed[cand.Weekday()] {
				return cand.Format("2006-01-02")
			}
		}
		return today.AddDate(0, 0, 7).Format("2006-01-02")

	case strings.HasPrefix(rule, "m:"):
		val := rule[2:]
		isLast := val == "last"
		dayNum := 31
		if !isLast {
			if n, convErr := strconv.Atoi(val); convErr == nil && n >= 1 && n <= 31 {
				dayNum = n
			} else {
				dayNum = 1
			}
		}
		thisMonth := addMonthsClamped(today, 0, dayNum, isLast).Format("2006-01-02")
		if (includeToday && thisMonth >= todayStr) || (!includeToday && thisMonth > todayStr) {
			return thisMonth
		}
		return addMonthsClamped(today, 1, dayNum, isLast).Format("2006-01-02")

	case strings.HasPrefix(rule, "every:"):
		if m := everyTokenRe.FindStringSubmatch(rule[6:]); m != nil {
			n, _ := strconv.Atoi(m[1])
			if n < 1 {
				n = 1
			}
			if includeToday {
				return todayStr
			}
			switch m[2] {
			case "d":
				return today.AddDate(0, 0, n).Format("2006-01-02")
			case "w":
				return today.AddDate(0, 0, n*7).Format("2006-01-02")
			case "m":
				return addMonthsClamped(today, n, today.Day(), false).Format("2006-01-02")
			case "y":
				return today.AddDate(n, 0, 0).Format("2006-01-02")
			}
		}

	case strings.HasPrefix(rule, "y:"):
		parts := strings.Split(rule[2:], "-")
		if len(parts) == 2 {
			mm, _ := strconv.Atoi(parts[0])
			dd, _ := strconv.Atoi(parts[1])
			if mm < 1 || mm > 12 {
				mm = 1
			}
			if dd < 1 || dd > 31 {
				dd = 1
			}
			thisYear := time.Date(today.Year(), time.Month(mm), dd, 12, 0, 0, 0, today.Location()).Format("2006-01-02")
			if (includeToday && thisYear >= todayStr) || (!includeToday && thisYear > todayStr) {
				return thisYear
			}
			return time.Date(today.Year()+1, time.Month(mm), dd, 12, 0, 0, 0, today.Location()).Format("2006-01-02")
		}
	}

	return today.AddDate(0, 0, 7).Format("2006-01-02")
}

func legacyToCompactRule(ruleRaw, todayStr string) string {
	rule := strings.ToLower(strings.TrimSpace(ruleRaw))
	interval := 1
	if m := countRe.FindStringSubmatch(rule); m != nil {
		if n, err := strconv.Atoi(m[1]); err == nil && n > 0 {
			interval = n
		}
	}

	if interval == 1 {
		for name, code := range legacyWeekdayCode {
			if matched, _ := regexp.MatchString(`(?i)\b`+regexp.QuoteMeta(name)+`\b`, rule); matched {
				return "w:" + code
			}
		}
	}

	today, err := time.Parse("2006-01-02", todayStr)
	if err != nil {
		today = time.Now()
	}

	if strings.Contains(rule, "month") || strings.Contains(rule, "mes") {
		if interval > 1 {
			return fmt.Sprintf("every:%dm", interval)
		}
		return fmt.Sprintf("m:%d", today.Day())
	}
	if strings.Contains(rule, "year") || strings.Contains(rule, "año") {
		return fmt.Sprintf("y:%02d-%02d", today.Month(), today.Day())
	}
	if strings.Contains(rule, "week") || strings.Contains(rule, "semana") {
		return fmt.Sprintf("every:%dw", interval)
	}
	return fmt.Sprintf("every:%dd", interval)
}

func ComputeNextDueDate(ruleRaw, _ string, todayStr string) string {
	return ComputeNextDueDateWithToday(ruleRaw, todayStr, false)
}

func ComputeNextDueDateWithToday(ruleRaw, todayStr string, includeToday bool) string {
	trimmed := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(ruleRaw)), "@")
	if strings.HasPrefix(trimmed, "w:") ||
		strings.HasPrefix(trimmed, "m:") ||
		strings.HasPrefix(trimmed, "every:") ||
		strings.HasPrefix(trimmed, "y:") {
		return nextFromCompactRule(trimmed, todayStr, includeToday)
	}
	return nextFromCompactRule(legacyToCompactRule(trimmed, todayStr), todayStr, includeToday)
}

func BuildCompactRecurringTask(title, compactRule, todayStr string) string {
	cleanRule := strings.TrimPrefix(strings.TrimSpace(compactRule), "@")
	initialDue := ComputeNextDueDateWithToday("@"+cleanRule, todayStr, true)
	return fmt.Sprintf("%s @%s @%s", strings.TrimSpace(title), cleanRule, initialDue)
}

func RescheduleTaskText(taskText, todayStr string) (string, string) {
	rule := ExtractRecurrenceRule(taskText)
	if rule == "" {
		rule = "@every:7d"
	}
	nextDue := ComputeNextDueDate(rule, ExtractDueDate(taskText), todayStr)
	cleaned := strings.TrimSpace(doneDateRe.ReplaceAllString(taskText, ""))

	if compactDueRe.MatchString(cleaned) {
		cleaned = compactDueRe.ReplaceAllStringFunc(cleaned, func(match string) string {
			lead := ""
			trail := ""
			if strings.HasPrefix(match, " ") {
				lead = " "
			}
			if strings.HasSuffix(match, " ") {
				trail = " "
			}
			return lead + "@" + nextDue + trail
		})
	} else if legacyDueRe.MatchString(cleaned) {
		cleaned = legacyDueRe.ReplaceAllString(cleaned, "📅 "+nextDue)
	} else {
		cleaned = cleaned + " @" + nextDue
	}
	return strings.TrimSpace(cleaned), nextDue
}

func RevertTaskDueToToday(taskText, todayStr string) string {
	cleaned := strings.TrimSpace(doneDateRe.ReplaceAllString(taskText, ""))

	if compactDueRe.MatchString(cleaned) {
		cleaned = compactDueRe.ReplaceAllStringFunc(cleaned, func(match string) string {
			lead := ""
			trail := ""
			if strings.HasPrefix(match, " ") {
				lead = " "
			}
			if strings.HasSuffix(match, " ") {
				trail = " "
			}
			return lead + "@" + todayStr + trail
		})
	} else if legacyDueRe.MatchString(cleaned) {
		cleaned = legacyDueRe.ReplaceAllString(cleaned, "📅 "+todayStr)
	} else {
		cleaned = cleaned + " @" + todayStr
	}
	return strings.TrimSpace(cleaned)
}

func GetLastResetDate(content string) string {
	fm := fmRe.FindStringSubmatch(content)
	if fm == nil {
		return ""
	}
	m := lastRstRe.FindStringSubmatch(fm[1])
	if m == nil {
		return ""
	}
	return m[1]
}

func SetLastResetDate(content, dateStr string) string {
	lineEnding := "\n"
	if strings.Contains(content, "\r\n") {
		lineEnding = "\r\n"
	}
	if fm := fmRe.FindStringSubmatch(content); fm != nil {
		if lastRstRe.MatchString(fm[1]) {
			return lastRstRe.ReplaceAllString(content, "last_reset: "+dateStr)
		}
		updated := fm[1] + lineEnding + "last_reset: " + dateStr
		return strings.Replace(content, fm[1], updated, 1)
	}
	trimmed := strings.TrimLeft(content, "\r\n")
	return fmt.Sprintf("---%slast_reset: %s%s---%s%s%s", lineEnding, dateStr, lineEnding, lineEnding, lineEnding, trimmed)
}

type RoutineResetResult struct {
	ResetContent   string
	CompletedNames []string
	TotalCount     int
	PrevDate       string
}

func ResetRoutinesContent(content, todayStr string) RoutineResetResult {
	prevDate := GetLastResetDate(content)
	lineEnding := "\n"
	if strings.Contains(content, "\r\n") {
		lineEnding = "\r\n"
	}
	normalized := strings.ReplaceAll(content, "\r\n", "\n")
	lines := strings.Split(normalized, "\n")

	completed := make([]string, 0)
	total := 0

	for i, line := range lines {
		m := taskRe.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		total++
		done := m[3] == "x" || m[3] == "X"
		cleanText := strings.TrimSpace(doneDateRe.ReplaceAllString(m[4], ""))
		if done && cleanText != "" {
			completed = append(completed, cleanText)
		}
		lines[i] = fmt.Sprintf("%s%s [ ] %s", m[1], m[2], cleanText)
	}

	joined := strings.Join(lines, lineEnding)
	return RoutineResetResult{
		ResetContent:   SetLastResetDate(joined, todayStr),
		CompletedNames: completed,
		TotalCount:     total,
		PrevDate:       prevDate,
	}
}

func DeriveSiblingPath(todoPath, filename string) string {
	clean := strings.TrimPrefix(strings.ReplaceAll(todoPath, "\\", "/"), "/")
	dir := path.Dir(clean)
	if dir == "." || dir == "" {
		return filename
	}
	return dir + "/" + filename
}
