package ui

import (
	"strings"

	"github.com/charmbracelet/lipgloss"
)

// renderDodoArt renders a compact 14x14 pixel-art DoDo head (7x14 terminal cells)
// using Unicode half-blocks (▀ / ▄).
func renderDodoArt() string {
	grid := [14]string{
		".....ooqo.....",
		"...olwwwlo....",
		"..lwwwwwwwl...",
		".qwwwwwwwww...",
		".lwwossowwoo..",
		"qwwsyysqllsq..",
		"qwwoyqwysysq..",
		"qwwoyqqyyyyq..",
		"olwyyyyyyyqqq.",
		".lwwyyyyyqppp.",
		".qlwyyyyoppppq",
		"..lwwsssqppppq",
		"...ooooooppppo",
		"..........oop.",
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

	rows := make([]string, 0, 7)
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
