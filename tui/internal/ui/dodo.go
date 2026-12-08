package ui

import (
	"strings"

	"github.com/charmbracelet/lipgloss"
)

// renderDodoArt renders a compact 3-row (6x10 pixel) Tokyo Night pixel-art dodo
// using Unicode upper half-blocks (▀) so it sits neatly beside the TUI header
// without consuming any extra vertical space.
func renderDodoArt() string {
	// Palette:
	//   '.' = transparent
	//   'b' = slate blue body (#7aa2f7)
	//   'd' = darker wing/shadow (#565f89)
	//   'c' = light belly (#a9b1d6)
	//   'w' = eye highlight (#e2e8f0)
	//   'k' = hooked golden beak (#e0af68)
	//   't' = fluffy lavender tail tuft (#bb9af7)
	//   'f' = orange feet (#ff9e64)
	grid := [6]string{
		"...bb.....",
		".kkbwb....",
		"k...bbdt..",
		"...bdcbtt.",
		"....bccd..",
		"....f.f...",
	}

	palette := map[byte]lipgloss.Color{
		'b': lipgloss.Color("#7aa2f7"),
		'd': lipgloss.Color("#565f89"),
		'c': lipgloss.Color("#a9b1d6"),
		'w': lipgloss.Color("#e2e8f0"),
		'k': lipgloss.Color("#e0af68"),
		't': lipgloss.Color("#bb9af7"),
		'f': lipgloss.Color("#ff9e64"),
	}

	rows := make([]string, 0, 3)
	for y := 0; y < 6; y += 2 {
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
