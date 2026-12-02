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
	dueDateRe  = regexp.MustCompile(`📅\s*(\d{4}-\d{2}-\d{2})`)
	recurRe    = regexp.MustCompile(`🔁\s*([^📅✅⏳🛫➕🔺⏫🔼🔽⏬#]+)`)
	doneDateRe = regexp.MustCompile(`\s*✅\s*\d{4}-\d{2}-\d{2}`)
	countRe    = regexp.MustCompile(`(?i)every\s+(\d+)\s+(day|days|week|weeks|month|months|year|years|día|días|semana|semanas|mes|meses|año|años)`)
	fmRe       = regexp.MustCompile(`(?s)^---\r?\n(.*?)\r?\n---`)
	lastRstRe  = regexp.MustCompile(`(?m)^last_reset:\s*(\d{4}-\d{2}-\d{2})\s*$`)
	boldRe     = regexp.MustCompile(`\*\*(.+?)\*\*`)
)

var weekdayMap = map[string]time.Weekday{
	"sunday":    time.Sunday,
	"sun":       time.Sunday,
	"domingo":   time.Sunday,
	"monday":    time.Monday,
	"mon":       time.Monday,
	"lunes":     time.Monday,
	"tuesday":   time.Tuesday,
	"tue":       time.Tuesday,
	"martes":    time.Tuesday,
	"wednesday": time.Wednesday,
	"wed":       time.Wednesday,
	"miercoles": time.Wednesday,
	"miércoles": time.Wednesday,
	"thursday":  time.Thursday,
	"thu":       time.Thursday,
	"jueves":    time.Thursday,
	"friday":    time.Friday,
	"fri":       time.Friday,
	"viernes":   time.Friday,
	"saturday":  time.Saturday,
	"sat":       time.Saturday,
	"sabado":    time.Saturday,
	"sábado":    time.Saturday,
}

func TodayISO() string {
	return time.Now().Format("2006-01-02")
}

func ExtractDueDate(text string) string {
	m := dueDateRe.FindStringSubmatch(text)
	if m == nil {
		return ""
	}
	return m[1]
}

func ExtractRecurrenceRule(text string) string {
	m := recurRe.FindStringSubmatch(text)
	if m == nil {
		return ""
	}
	return strings.TrimSpace(m[1])
}

func IsTaskDueOrOverdue(text, today string) bool {
	due := ExtractDueDate(text)
	if due == "" {
		return true
	}
	return due <= today
}

func CleanTaskTitle(text string) string {
	s := dueDateRe.ReplaceAllString(text, " ")
	s = doneDateRe.ReplaceAllString(s, " ")
	s = recurRe.ReplaceAllString(s, " ")
	s = boldRe.ReplaceAllString(s, "$1")
	return strings.Join(strings.Fields(s), " ")
}

func addMonthsSafe(t time.Time, months int) time.Time {
	y, m, d := t.Date()
	first := time.Date(y, m+time.Month(months), 1, 12, 0, 0, 0, t.Location())
	lastDay := first.AddDate(0, 1, -1).Day()
	if d > lastDay {
		d = lastDay
	}
	return time.Date(first.Year(), first.Month(), d, 12, 0, 0, 0, t.Location())
}

func nextWeekdayAfter(base time.Time, target time.Weekday, minWeeks int) time.Time {
	diff := (int(target) - int(base.Weekday()) + 7) % 7
	if diff == 0 {
		if minWeeks < 1 {
			minWeeks = 1
		}
		diff = 7 * minWeeks
	} else if minWeeks > 1 {
		diff += 7 * (minWeeks - 1)
	}
	return base.AddDate(0, 0, diff)
}

func ComputeNextDueDate(ruleRaw, currentDue, todayStr string) string {
	rule := strings.ToLower(strings.TrimSpace(ruleRaw))
	whenDone := strings.Contains(rule, "when done")

	todayDate, err := time.Parse("2006-01-02", todayStr)
	if err != nil {
		todayDate = time.Now()
	}

	base := todayDate
	if !whenDone && currentDue != "" {
		if parsed, parseErr := time.Parse("2006-01-02", currentDue); parseErr == nil {
			base = parsed
		}
	}

	interval := 1
	if m := countRe.FindStringSubmatch(rule); m != nil {
		if n, convErr := strconv.Atoi(m[1]); convErr == nil && n > 0 {
			interval = n
		}
	}

	var targetDow *time.Weekday
	for name, dow := range weekdayMap {
		if matched, _ := regexp.MatchString(`(?i)\b`+regexp.QuoteMeta(name)+`\b`, rule); matched {
			d := dow
			targetDow = &d
			break
		}
	}

	stepOnce := func(d time.Time) time.Time {
		if strings.Contains(rule, "month") || strings.Contains(rule, "mes") {
			return addMonthsSafe(d, interval)
		}
		if strings.Contains(rule, "year") || strings.Contains(rule, "año") {
			return d.AddDate(interval, 0, 0)
		}
		if strings.Contains(rule, "week") || strings.Contains(rule, "semana") || targetDow != nil {
			if targetDow != nil {
				return nextWeekdayAfter(d, *targetDow, interval)
			}
			return d.AddDate(0, 0, 7*interval)
		}
		return d.AddDate(0, 0, interval)
	}

	next := stepOnce(base)
	if !whenDone {
		for guard := 0; next.Format("2006-01-02") <= todayStr && guard < 100; guard++ {
			next = stepOnce(next)
		}
	}
	return next.Format("2006-01-02")
}

func RescheduleTaskText(taskText, todayStr string) (string, string) {
	rule := ExtractRecurrenceRule(taskText)
	if rule == "" {
		rule = "every week"
	}
	currentDue := ExtractDueDate(taskText)
	nextDue := ComputeNextDueDate(rule, currentDue, todayStr)

	cleaned := strings.TrimSpace(doneDateRe.ReplaceAllString(taskText, ""))
	if dueDateRe.MatchString(cleaned) {
		cleaned = dueDateRe.ReplaceAllString(cleaned, "📅 "+nextDue)
	} else {
		cleaned = cleaned + " 📅 " + nextDue
	}
	return cleaned, nextDue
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
