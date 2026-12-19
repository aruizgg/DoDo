# DoDo

Herramienta ligera y sin servidores para gestionar tus notas de tareas de Obsidian (`_ToDo.md`, `_Rutinas.md`, `_Recurrentes.md`, `Archivos/Tareas/*.md` y `_Log.md`) desde **el móvil (PWA)** y desde **la terminal en PC / Omarchy (TUI en Go)**, sincronizando directamente con tu repositorio de GitHub y **evitando conflictos de Git**.

---

## ¿Por qué evita desincronizaciones?

En lugar de hacer `git pull / push` de archivos completos (que produce conflictos cuando dos dispositivos editan a la vez), ambos clientes:

1. **Preservan tu Markdown al 100%** (frontmatter YAML, encabezados, callouts, subtareas indentadas, bloques de código, `#tags` y fechas del plugin *Tasks* como `📅 2026-12-05`).
2. **Sincronizan operaciones atómicas** (`toggle`, `add`, `edit`, `delete`) contra la API de GitHub con bloqueo optimista (`SHA`).
3. Si otro dispositivo (o Obsidian) modificó `_ToDo.md` mientras tanto (`409 Conflict`), descargan automáticamente la última versión, **reaplican tus cambios a nivel de tarea** y guardan sin intervención manual.
4. En el móvil, las acciones hechas **sin cobertura** quedan en una cola local y se sincronizan automáticamente al recuperar conexión.

---

## 1. Crear el token de GitHub (Fine-Grained PAT)

Solo necesitas crear un token una vez:

1. Ve a **GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. En **Repository access**, selecciona **Only select repositories** y elige únicamente tu repositorio de Obsidian.
3. En **Permissions → Repository permissions**, pon **Contents** en **Read and write**.
4. Genera el token y cópialo (`github_pat_...`).

---

## 2. Instalar la TUI en PC / Omarchy (Linux) o Windows

### En Omarchy / Linux
```bash
cd tui
go build -ldflags="-s -w" -o ~/.local/bin/todo ./cmd/obsidian-todo
```
Luego simplemente ejecuta:
```bash
todo
```

### En Windows (PowerShell)
```powershell
cd tui
.\install-windows.ps1
```
Instala `DoDo.exe` en `%LOCALAPPDATA%\DoDo` y crea/actualiza el acceso directo en el Menú Inicio (y en la barra de tareas si ya está anclado) con su propio icono de aplicación en lugar de agruparse bajo la terminal genérica.

Si prefieres compilar manualmente en el directorio actual:
```powershell
cd tui
go build -ldflags="-s -w" -o obsidian-todo.exe ./cmd/obsidian-todo
.\obsidian-todo.exe
```

La primera vez que la abras aparecerá un asistente interactivo para introducir tu usuario, repo, rama, ruta (`_ToDo.md`) y token. Se guarda en `~/.config/obsidian-todo/config.json` (con permisos `600`).

### Atajos de teclado en la TUI
| Tecla | Acción |
| --- | --- |
| `j` / `k` o `↑` / `↓` | Moverse entre tareas |
| `Space` / `Enter` | Marcar o desmarcar tarea |
| `a` | Añadir tarea en la sección actual |
| `e` | Editar tarea seleccionada |
| `d` | Eliminar tarea (con confirmación) |
| `/` | Filtrar tareas en tiempo real |
| `h` | Ocultar / mostrar completadas |
| `r` | Forzar sincronización con GitHub |
| `c` | Abrir configuración |
| `q` | Salir |

---

## 3. Usar e instalar la PWA en el móvil

### Desarrollo / prueba local
```bash
cd pwa
npm install
npm run dev -- --host
```

### Despliegue gratuito en GitHub Pages
Este repositorio incluye [`.github/workflows/deploy-pwa.yml`](.github/workflows/deploy-pwa.yml):
1. Sube este proyecto a un repositorio de GitHub.
2. En **Settings → Pages → Source**, elige **GitHub Actions**.
3. Al hacer push a `main`, se publicará automáticamente tu PWA.
4. Ábrela desde el navegador del móvil (Chrome en Android o Safari en iOS) y pulsa **Añadir a pantalla de inicio** para usarla como una app nativa.
