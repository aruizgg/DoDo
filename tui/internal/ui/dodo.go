package ui

import (
	"strings"

	"github.com/charmbracelet/lipgloss"
)

// renderDodoArt renders a crisp 12x14 pixel-art dodo head (6x14 terminal cells)
// using Unicode half-blocks (▀ / ▄) faithfully styled after the user's DoDo mascot.
func renderDodoArt() string {
	// Palette:
	//   '.' = transparent
	//   'o' = deep purple outline (#24143e)
	//   'p' = chunky purple beak (#422a66)
	//   'w' = crisp white feathers & eye shine (#faf8ff)
	//   'l' = soft lavender shading (#d8c4f4)
	//   's' = warm peach brow/chin shadow (#ecb286)
	//   'y' = warm golden face (#fcd486)
	grid := [12]string{
		"....oooooo....",
		"..oowwwwwloo..",
		".olwwwwwwwwlo.",
		".olwwooowwwlo.",
		".olwosssoswlo.",
		".olwyowoyysyo.",
		".olwyyooyyyoo.",
		".olwyyyyyyopp.",
		".olwsyyyyoppp.",
		"..olwosssopppo",
		"llllwwlllopppo",
		"lwwwwwwwwwlo.o",
	}

	palette := map[byte]lipgloss.Color{
		'o': lipgloss.Color("#24143e"),
		'p': lipgloss.Color("#422a66"),
		'w': lipgloss.Color("#faf8ff"),
		'l': lipgloss.Color("#d8c4f4"),
		's': lipgloss.Color("#ecb286"),
		'y': lipgloss.Color("#fcd486"),
	}

	rows := make([]string, 0, 6)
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
