package ui

import (
	"strings"

	"github.com/charmbracelet/lipgloss"
)

// renderDodoArt renders a crisp 16x16 pixel-art DoDo head (8x16 terminal cells)
// using Unicode half-blocks (▀ / ▄).
func renderDodoArt() string {
	grid := [16]string{
		"......ooqo......",
		"....olwwwllo....",
		"..olwwwwwwwl....",
		"..pwwwwwwwwwl...",
		".qwwwwwwwwwww...",
		".lwwossowwwwoo..",
		".wwwsyysqllosq..",
		"qwwoyqwyyssysq..",
		"qwwoyqqyyyyyqq..",
		"olwpyyyyyyyyqqq.",
		".lwwyyyyyyyqppp.",
		".qlwqyyyyyoppppq",
		"..lwwpssssqppppq",
		"...ooooooopppppo",
		"...........oopp.",
		"............oq..",
	}

	palette := map[byte]lipgloss.Color{
		'o': lipgloss.Color("#24143e"),
		'p': lipgloss.Color("#422a66"),
		'q': lipgloss.Color("#301e52"),
		'w': lipgloss.Color("#faf8ff"),
		'l': lipgloss.Color("#d8c4f4"),
		's': lipgloss.Color("#ecb286"),
		'y': lipgloss.Color("#fcd486"),
	}

	rows := make([]string, 0, 8)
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
