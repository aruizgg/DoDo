package ui

import (
	"strings"

	"github.com/charmbracelet/lipgloss"
)

// renderDodoArt renders a compact pixel-art dodo head (8x12 pixels -> 4x12 terminal cells)
// in Tokyo Night colors using Unicode half-blocks (▀ / ▄).
func renderDodoArt() string {
	// Palette:
	//   '.' = transparent
	//   'w' = fluffy white feathers (#e2e8f0)
	//   'l' = soft lavender shading (#bb9af7)
	//   'y' = warm golden face (#e0af68)
	//   'p' = chunky purple beak (#5a4b81)
	//   'q' = darker beak shadow (#362c54)
	//   'k' = dark eye core (#1a1b26)
	//   'e' = bright eye sparkle (#ffffff)
	grid := [8]string{
		"...llwwww...",
		"..lwwwwwwl..",
		".lwwyyyyww..",
		".lwyekyyyk..",
		".lwykkyppp..",
		"..lwyypppq..",
		"...lwwyppq..",
		"....lwww....",
	}

	palette := map[byte]lipgloss.Color{
		'w': lipgloss.Color("#e2e8f0"),
		'l': lipgloss.Color("#bb9af7"),
		'y': lipgloss.Color("#e0af68"),
		'p': lipgloss.Color("#5a4b81"),
		'q': lipgloss.Color("#362c54"),
		'k': lipgloss.Color("#1a1b26"),
		'e': lipgloss.Color("#ffffff"),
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
