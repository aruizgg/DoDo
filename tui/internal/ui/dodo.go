package ui

import (
	"strings"

	"github.com/charmbracelet/lipgloss"
)

// renderDodoArt renders a compact 8x8 full-body pixel-art DoDo facing left
// (4x8 terminal cells) using Unicode half-blocks (▀ / ▄).
func renderDodoArt() string {
	grid := [8]string{
		"..www...",
		".woyww..",
		"ppyywww.",
		"q.yywwlw",
		"..yywll.",
		"..sywwl.",
		"...sll..",
		"...p.p..",
	}

	palette := map[byte]lipgloss.Color{
		'o': lipgloss.Color("#1a1030"),
		'p': lipgloss.Color("#6c4ba6"),
		'q': lipgloss.Color("#4c317a"),
		'w': lipgloss.Color("#faf8ff"),
		'l': lipgloss.Color("#d8c4f4"),
		's': lipgloss.Color("#ecb286"),
		'y': lipgloss.Color("#fcd486"),
	}

	rows := make([]string, 0, 4)
	for y := 0; y < len(grid); y += 2 {
		var row strings.Builder
		top := grid[y]
		bot := grid[y+1]
		for x := 0; x < len(top); x++ {
			tc, hasTop := palette[top[x]]
			bc, hasBot := palette[bot[x]]
			switch {
			case hasTop && hasBot:
				row.WriteString(lipgloss.NewStyle().Foreground(tc).Background(bc).Render("▀"))
			case hasTop:
				row.WriteString(lipgloss.NewStyle().Foreground(tc).Render("▀"))
			case hasBot:
				row.WriteString(lipgloss.NewStyle().Foreground(bc).Render("▄"))
			default:
				row.WriteByte(' ')
			}
		}
		rows = append(rows, row.String())
	}
	return strings.Join(rows, "\n")
}
