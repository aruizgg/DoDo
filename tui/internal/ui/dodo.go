package ui

import (
	"strings"

	"github.com/charmbracelet/lipgloss"
)

// renderDodoArt renders a chonky sitting pixel-art dodo (10x12 pixels -> 5x12 terminal cells)
// in Tokyo Night colors using Unicode half-blocks (▀ / ▄).
func renderDodoArt() string {
	// Palette:
	//   '.' = transparent
	//   'w' = fluffy white (#e2e8f0)
	//   'l' = soft lavender shading (#bb9af7)
	//   'y' = warm golden face & belly (#e0af68)
	//   'p' = deep purple beak, eye & sitting feet (#4b3f72)
	//   'k' = darker outline/eye core (#24283b)
	//   'd' = wing edge shadow (#7aa2f7)
	grid := [10]string{
		"....wwww....",
		"..llwyyyw...",
		".lwwykyypp..",
		".lwwyyyyppw.",
		".lwddyyyyyw.",
		".lwwdyyyyyw.",
		"wlwwdyyyyyw.",
		"wllwwyyyypp.",
		".lllppyypp..",
		"....pp..p...",
	}

	palette := map[byte]lipgloss.Color{
		'w': lipgloss.Color("#e2e8f0"),
		'l': lipgloss.Color("#bb9af7"),
		'y': lipgloss.Color("#e0af68"),
		'p': lipgloss.Color("#4b3f72"),
		'k': lipgloss.Color("#24283b"),
		'd': lipgloss.Color("#7aa2f7"),
	}

	rows := make([]string, 0, 5)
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
