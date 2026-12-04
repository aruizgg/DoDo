package markdown

import (
	"regexp"
	"strings"
)

type LineKind int

const (
	LineOther LineKind = iota
	LineHeading
	LineTask
)

// Line represents a single line of a Markdown document, preserving exact formatting.
type Line struct {
	Raw          string
	Kind         LineKind
	HeadingLevel int
	HeadingText  string

	// Task fields (valid when Kind == LineTask)
	Indent     string
	Bullet     string
	Done       bool
	CheckChar  string
	Text       string
	Section    string
	Occurrence int
}

// TaskRef uniquely identifies a task in a document independent of line numbers.
type TaskRef struct {
	Section    string `json:"section"`
	Text       string `json:"text"`
	Occurrence int    `json:"occurrence"`
}

// OpKind describes an atomic task-level operation for conflict-free merging.
type OpKind string

const (
	OpToggle      OpKind = "toggle"
	OpEdit        OpKind = "edit"
	OpDelete      OpKind = "delete"
	OpAdd         OpKind = "add"
	OpIndent      OpKind = "indent"
	OpOutdent     OpKind = "outdent"
	OpMoveOrder   OpKind = "move_order"
	OpMoveSection OpKind = "move_section"
)

// Op represents an intent-based mutation that can be replayed cleanly on top of
// a newer version of the file when a remote conflict (HTTP 409) occurs.
type Op struct {
	Kind       OpKind   `json:"kind"`
	Target     TaskRef  `json:"target"`
	After      *TaskRef `json:"after,omitempty"`
	Done       bool     `json:"done,omitempty"`
	NewText    string   `json:"newText,omitempty"`
	Indent     string   `json:"indent,omitempty"`
	Direction  string   `json:"direction,omitempty"`
	NewSection string   `json:"newSection,omitempty"`
}

// Document is a lossless representation of a Markdown file.
type Document struct {
	Lines           []Line
	LineEnding      string
	TrailingNewline bool
}

var (
	headingRe = regexp.MustCompile(`^(#{1,6})\s+(.+?)\s*$`)
	taskRe    = regexp.MustCompile(`^([ \t]*)([-*+])\s+\[([ xX])\]\s?(.*)$`)
)

// Parse parses a Markdown string into a lossless Document.
func Parse(content string) *Document {
	lineEnding := "\n"
	if strings.Contains(content, "\r\n") {
		lineEnding = "\r\n"
	}

	normalized := strings.ReplaceAll(content, "\r\n", "\n")
	trailingNewline := strings.HasSuffix(normalized, "\n")
	if trailingNewline {
		normalized = strings.TrimSuffix(normalized, "\n")
	}

	var rawLines []string
	if normalized == "" && !trailingNewline {
		rawLines = []string{}
	} else {
		rawLines = strings.Split(normalized, "\n")
	}

	doc := &Document{
		Lines:           make([]Line, 0, len(rawLines)),
		LineEnding:      lineEnding,
		TrailingNewline: trailingNewline,
	}

	inFrontmatter := false
	inCodeBlock := false

	for i, raw := range rawLines {
		if i == 0 && strings.TrimSpace(raw) == "---" {
			inFrontmatter = true
			doc.Lines = append(doc.Lines, Line{Raw: raw, Kind: LineOther})
			continue
		}
		if inFrontmatter {
			doc.Lines = append(doc.Lines, Line{Raw: raw, Kind: LineOther})
			if strings.TrimSpace(raw) == "---" {
				inFrontmatter = false
			}
			continue
		}

		trimmed := strings.TrimSpace(raw)
		if strings.HasPrefix(trimmed, "```") || strings.HasPrefix(trimmed, "~~~") {
			inCodeBlock = !inCodeBlock
			doc.Lines = append(doc.Lines, Line{Raw: raw, Kind: LineOther})
			continue
		}
		if inCodeBlock {
			doc.Lines = append(doc.Lines, Line{Raw: raw, Kind: LineOther})
			continue
		}

		if m := headingRe.FindStringSubmatch(raw); m != nil {
			doc.Lines = append(doc.Lines, Line{
				Raw:          raw,
				Kind:         LineHeading,
				HeadingLevel: len(m[1]),
				HeadingText:  strings.TrimSpace(m[2]),
			})
			continue
		}

		if m := taskRe.FindStringSubmatch(raw); m != nil {
			done := m[3] == "x" || m[3] == "X"
			doc.Lines = append(doc.Lines, Line{
				Raw:       raw,
				Kind:      LineTask,
				Indent:    m[1],
				Bullet:    m[2],
				Done:      done,
				CheckChar: m[3],
				Text:      m[4],
			})
			continue
		}

		doc.Lines = append(doc.Lines, Line{Raw: raw, Kind: LineOther})
	}

	doc.reindex()
	return doc
}

func normalizeKey(s string) string {
	return strings.TrimSpace(strings.ToLower(s))
}

func (d *Document) reindex() {
	currentSection := ""
	counts := make(map[string]int)

	for i := range d.Lines {
		switch d.Lines[i].Kind {
		case LineHeading:
			currentSection = d.Lines[i].HeadingText
		case LineTask:
			d.Lines[i].Section = currentSection
			key := normalizeKey(currentSection) + "\x00" + normalizeKey(d.Lines[i].Text)
			d.Lines[i].Occurrence = counts[key]
			counts[key]++
		}
	}
}

// TaskItem is a view of a task line with its line index in the Document.
type TaskItem struct {
	LineIndex  int
	Section    string
	Indent     string
	Done       bool
	Text       string
	Occurrence int
}

// Ref returns the stable TaskRef for this item.
func (t TaskItem) Ref() TaskRef {
	return TaskRef{
		Section:    t.Section,
		Text:       t.Text,
		Occurrence: t.Occurrence,
	}
}

// Tasks returns all tasks in document order.
func (d *Document) Tasks() []TaskItem {
	out := make([]TaskItem, 0)
	for i, l := range d.Lines {
		if l.Kind == LineTask {
			out = append(out, TaskItem{
				LineIndex:  i,
				Section:    l.Section,
				Indent:     l.Indent,
				Done:       l.Done,
				Text:       l.Text,
				Occurrence: l.Occurrence,
			})
		}
	}
	return out
}

// Sections returns the ordered list of unique section headings in the document.
func (d *Document) Sections() []string {
	seen := make(map[string]bool)
	out := make([]string, 0)
	for _, l := range d.Lines {
		if l.Kind == LineHeading && !seen[l.HeadingText] {
			seen[l.HeadingText] = true
			out = append(out, l.HeadingText)
		}
	}
	return out
}

func (d *Document) findTaskIndex(ref TaskRef) int {
	targetSec := normalizeKey(ref.Section)
	targetTxt := normalizeKey(ref.Text)

	// 1. Exact section + text + occurrence match.
	for i, l := range d.Lines {
		if l.Kind == LineTask &&
			normalizeKey(l.Section) == targetSec &&
			normalizeKey(l.Text) == targetTxt &&
			l.Occurrence == ref.Occurrence {
			return i
		}
	}

	// 2. Fallback: exact section + text (in case an earlier duplicate was removed remotely).
	for i, l := range d.Lines {
		if l.Kind == LineTask &&
			normalizeKey(l.Section) == targetSec &&
			normalizeKey(l.Text) == targetTxt {
			return i
		}
	}

	// 3. Fallback: text anywhere (in case the task was moved to another section).
	for i, l := range d.Lines {
		if l.Kind == LineTask && normalizeKey(l.Text) == targetTxt {
			return i
		}
	}

	return -1
}

func formatTaskLine(l Line) string {
	check := " "
	if l.Done {
		if l.CheckChar == "X" {
			check = "X"
		} else {
			check = "x"
		}
	}
	bullet := l.Bullet
	if bullet == "" {
		bullet = "-"
	}
	if l.Text == "" {
		return l.Indent + bullet + " [" + check + "]"
	}
	return l.Indent + bullet + " [" + check + "] " + l.Text
}

func indentWidth(indent string) int {
	return len(strings.ReplaceAll(indent, "\t", "  "))
}

func setTaskDone(l *Line, done bool) {
	l.Done = done
	if done {
		if l.CheckChar != "X" {
			l.CheckChar = "x"
		}
	} else {
		l.CheckChar = " "
	}
	l.Raw = formatTaskLine(*l)
}

func (d *Document) taskBlockEnd(startIdx int) int {
	baseIndent := indentWidth(d.Lines[startIdx].Indent)
	end := startIdx + 1
	for end < len(d.Lines) {
		l := d.Lines[end]
		if l.Kind != LineTask {
			break
		}
		if indentWidth(l.Indent) <= baseIndent {
			break
		}
		end++
	}
	return end
}

func (d *Document) findInsertIndexAfter(parentIdx int) int {
	return d.taskBlockEnd(parentIdx)
}

// ApplyOps replays a list of atomic operations on the document.
func (d *Document) ApplyOps(ops []Op) {
	for _, op := range ops {
		switch op.Kind {
		case OpToggle:
			idx := d.findTaskIndex(op.Target)
			if idx >= 0 {
				setTaskDone(&d.Lines[idx], op.Done)

				// Propagate upward to ancestor parent tasks in the same section.
				curIdx := idx
				for {
					curIndent := indentWidth(d.Lines[curIdx].Indent)
					if curIndent == 0 {
						break
					}
					parentIdx := -1
					for p := curIdx - 1; p >= 0; p-- {
						if d.Lines[p].Kind == LineHeading {
							break
						}
						if d.Lines[p].Kind == LineTask && indentWidth(d.Lines[p].Indent) < curIndent {
							parentIdx = p
							break
						}
					}
					if parentIdx < 0 {
						break
					}
					blockEnd := d.taskBlockEnd(parentIdx)
					if blockEnd > parentIdx+1 {
						allDone := true
						for j := parentIdx + 1; j < blockEnd; j++ {
							if !d.Lines[j].Done {
								allDone = false
								break
							}
						}
						setTaskDone(&d.Lines[parentIdx], allDone)
					}
					curIdx = parentIdx
				}
			}

		case OpEdit:
			idx := d.findTaskIndex(op.Target)
			if idx >= 0 {
				d.Lines[idx].Text = strings.TrimSpace(op.NewText)
				d.Lines[idx].Raw = formatTaskLine(d.Lines[idx])
				d.reindex()
			}

		case OpIndent:
			idx := d.findTaskIndex(op.Target)
			if idx >= 0 {
				cur := d.Lines[idx].Indent
				if len(strings.ReplaceAll(cur, "\t", "  ")) < 6 {
					d.Lines[idx].Indent = cur + "  "
					d.Lines[idx].Raw = formatTaskLine(d.Lines[idx])
				}
			}

		case OpOutdent:
			idx := d.findTaskIndex(op.Target)
			if idx >= 0 {
				cur := d.Lines[idx].Indent
				switch {
				case strings.HasPrefix(cur, "\t"):
					d.Lines[idx].Indent = cur[1:]
				case strings.HasPrefix(cur, "  "):
					d.Lines[idx].Indent = cur[2:]
				case strings.HasPrefix(cur, " "):
					d.Lines[idx].Indent = cur[1:]
				}
				d.Lines[idx].Raw = formatTaskLine(d.Lines[idx])
			}

		case OpDelete:
			idx := d.findTaskIndex(op.Target)
			if idx >= 0 {
				blockEnd := d.taskBlockEnd(idx)
				d.Lines = append(d.Lines[:idx], d.Lines[blockEnd:]...)
				d.reindex()
			}

		case OpAdd:
			indent := op.Indent
			insertAt := d.findInsertIndex(op.Target.Section)
			if op.After != nil {
				if parentIdx := d.findTaskIndex(*op.After); parentIdx >= 0 {
					insertAt = d.findInsertIndexAfter(parentIdx)
					if indent == "" {
						indent = d.Lines[parentIdx].Indent + "  "
					}
				}
			}
			newLine := Line{
				Kind:      LineTask,
				Indent:    indent,
				Bullet:    "-",
				Done:      op.Done,
				CheckChar: " ",
				Text:      strings.TrimSpace(op.NewText),
			}
			if op.Done {
				newLine.CheckChar = "x"
			}
			newLine.Raw = formatTaskLine(newLine)

			d.Lines = append(d.Lines, Line{})
			copy(d.Lines[insertAt+1:], d.Lines[insertAt:])
			d.Lines[insertAt] = newLine
			d.reindex()

		case OpMoveOrder:
			idx := d.findTaskIndex(op.Target)
			if idx < 0 {
				continue
			}
			blockEnd := d.taskBlockEnd(idx)
			targetIndent := indentWidth(d.Lines[idx].Indent)

			switch op.Direction {
			case "up":
				prevIdx := -1
				for i := idx - 1; i >= 0; i-- {
					if d.Lines[i].Kind == LineHeading {
						break
					}
					if d.Lines[i].Kind == LineTask {
						w := indentWidth(d.Lines[i].Indent)
						if w < targetIndent {
							break
						}
						if w == targetIndent {
							prevIdx = i
							break
						}
					}
				}
				if prevIdx >= 0 {
					first := append([]Line(nil), d.Lines[prevIdx:idx]...)
					second := append([]Line(nil), d.Lines[idx:blockEnd]...)
					copy(d.Lines[prevIdx:], second)
					copy(d.Lines[prevIdx+len(second):], first)
					d.reindex()
				}

			case "down":
				if blockEnd < len(d.Lines) && d.Lines[blockEnd].Kind == LineTask && indentWidth(d.Lines[blockEnd].Indent) == targetIndent {
					nextEnd := d.taskBlockEnd(blockEnd)
					first := append([]Line(nil), d.Lines[idx:blockEnd]...)
					second := append([]Line(nil), d.Lines[blockEnd:nextEnd]...)
					copy(d.Lines[idx:], second)
					copy(d.Lines[idx+len(second):], first)
					d.reindex()
				}
			}

		case OpMoveSection:
			idx := d.findTaskIndex(op.Target)
			if idx < 0 {
				continue
			}
			blockEnd := d.taskBlockEnd(idx)
			block := append([]Line(nil), d.Lines[idx:blockEnd]...)
			d.Lines = append(d.Lines[:idx], d.Lines[blockEnd:]...)

			targetSec := strings.TrimSpace(op.NewSection)
			if targetSec != "" {
				hasHeading := false
				normTarget := normalizeKey(targetSec)
				for _, l := range d.Lines {
					if l.Kind == LineHeading && normalizeKey(l.HeadingText) == normTarget {
						hasHeading = true
						break
					}
				}
				if !hasHeading {
					if len(d.Lines) > 0 && strings.TrimSpace(d.Lines[len(d.Lines)-1].Raw) != "" {
						d.Lines = append(d.Lines, Line{Raw: "", Kind: LineOther})
					}
					d.Lines = append(d.Lines, Line{
						Raw:          "## " + targetSec,
						Kind:         LineHeading,
						HeadingLevel: 2,
						HeadingText:  targetSec,
					})
				}
			}

			insertAt := d.findInsertIndex(op.NewSection)
			newLines := make([]Line, 0, len(d.Lines)+len(block))
			newLines = append(newLines, d.Lines[:insertAt]...)
			newLines = append(newLines, block...)
			newLines = append(newLines, d.Lines[insertAt:]...)
			d.Lines = newLines
			d.reindex()
		}
	}
}

func (d *Document) findInsertIndex(section string) int {
	if strings.TrimSpace(section) == "" {
		// Insert after the last task in the root section (before any heading),
		// or at the end of the file if there are no headings.
		lastRootTask := -1
		firstHeading := -1
		for i, l := range d.Lines {
			if l.Kind == LineHeading {
				firstHeading = i
				break
			}
			if l.Kind == LineTask {
				lastRootTask = i
			}
		}
		if lastRootTask >= 0 {
			return lastRootTask + 1
		}
		if firstHeading >= 0 {
			return firstHeading
		}
		return len(d.Lines)
	}

	targetSec := normalizeKey(section)
	headingIdx := -1
	nextHeadingIdx := len(d.Lines)
	lastTaskInSection := -1

	for i, l := range d.Lines {
		if l.Kind == LineHeading {
			if headingIdx == -1 {
				if normalizeKey(l.HeadingText) == targetSec {
					headingIdx = i
				}
			} else {
				nextHeadingIdx = i
				break
			}
		} else if headingIdx != -1 && l.Kind == LineTask {
			lastTaskInSection = i
		}
	}

	if lastTaskInSection >= 0 {
		return lastTaskInSection + 1
	}
	if headingIdx >= 0 {
		// Insert right after the heading (skipping a single blank line if present? No, right after heading or before next heading).
		if headingIdx+1 < nextHeadingIdx && strings.TrimSpace(d.Lines[headingIdx+1].Raw) == "" {
			return headingIdx + 1
		}
		return headingIdx + 1
	}

	// Section does not exist yet: append at the end.
	return len(d.Lines)
}

// Serialize converts the Document back into its exact Markdown representation.
func (d *Document) Serialize() string {
	raws := make([]string, len(d.Lines))
	for i, l := range d.Lines {
		raws[i] = l.Raw
	}
	out := strings.Join(raws, d.LineEnding)
	if d.TrailingNewline || (len(d.Lines) > 0 && !strings.HasSuffix(out, d.LineEnding)) {
		if len(d.Lines) > 0 && d.TrailingNewline {
			out += d.LineEnding
		}
	}
	return out
}
