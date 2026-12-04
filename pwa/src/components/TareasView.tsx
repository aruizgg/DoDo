import { useEffect, useMemo, useState } from 'react';
import { CornerDownLeft, Plus, X } from 'lucide-react';
import {
  formatCountdown,
  sortBaseTasks,
  type BaseTask,
  type BaseTaskFrontmatterPatch,
} from '../lib/baseTasks';
import type { TaskItem } from '../lib/markdown';

type SubView = 'por_hacer' | 'no_muia' | 'todas';

interface TareasViewProps {
  tasks: BaseTask[];
  today: string;
  searchFilter: string;
  expandedPath: string | null;
  onExpandedPathChange: (path: string | null) => void;
  onToggleEstado: (task: BaseTask) => void;
  onToggleSubtask: (task: BaseTask, subtask: TaskItem) => void;
  onAddSubtask: (task: BaseTask, text: string) => void;
  onDeleteSubtask: (task: BaseTask, subtask: TaskItem) => void;
  onUpdateProperties: (task: BaseTask, patch: BaseTaskFrontmatterPatch) => void;
  onUpdateNotes: (task: BaseTask, newNotes: string) => void;
  onSendToHoy: (task: BaseTask) => void;
  onCreateTask: (opts: {
    name: string;
    fecha?: string;
    categoria?: string;
    subcategoria?: string;
  }) => Promise<void> | void;
  isSyncing: boolean;
}

interface TaskDetailPanelProps {
  task: BaseTask;
  categorySuggestions: string[];
  onToggleSubtask: (task: BaseTask, subtask: TaskItem) => void;
  onAddSubtask: (task: BaseTask, text: string) => void;
  onDeleteSubtask: (task: BaseTask, subtask: TaskItem) => void;
  onUpdateProperties: (task: BaseTask, patch: BaseTaskFrontmatterPatch) => void;
  onUpdateNotes: (task: BaseTask, newNotes: string) => void;
  onSendToHoy: (task: BaseTask) => void;
}

function TaskDetailPanel({
  task,
  categorySuggestions,
  onToggleSubtask,
  onAddSubtask,
  onDeleteSubtask,
  onUpdateProperties,
  onUpdateNotes,
  onSendToHoy,
}: TaskDetailPanelProps) {
  const [newSubtask, setNewSubtask] = useState('');
  const [editingNotes, setEditingNotes] = useState(false);
  const [notesDraft, setNotesDraft] = useState(task.notesBody);
  const [fechaDraft, setFechaDraft] = useState(task.fechaDate);
  const [catDraft, setCatDraft] = useState(task.categoriaRaw);
  const [subcatDraft, setSubcatDraft] = useState(task.subcategoria);

  useEffect(() => {
    setFechaDraft(task.fechaDate);
    setCatDraft(task.categoriaRaw);
    setSubcatDraft(task.subcategoria);
  }, [task.fechaDate, task.categoriaRaw, task.subcategoria]);

  const handleAddSubtaskSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newSubtask.trim();
    if (!trimmed) return;
    onAddSubtask(task, trimmed);
    setNewSubtask('');
  };

  const handleSaveProps = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateProperties(task, {
      fecha: fechaDraft.trim(),
      categoria: catDraft.trim(),
      subcategoria: subcatDraft.trim(),
    });
  };

  const hasPropChanges =
    fechaDraft.trim() !== task.fechaDate ||
    catDraft.trim() !== task.categoriaRaw ||
    subcatDraft.trim() !== task.subcategoria;

  return (
    <div className="space-y-3 border-t border-[#1f2335] bg-[#0f111a]/70 px-3 py-3 text-xs">
      {/* # Notas viewer / editor */}
      <div>
        <div className="mb-1 flex items-center justify-between text-[10px] font-semibold tracking-wider text-[#7aa2f7] uppercase">
          <span># Notas</span>
          {!editingNotes && (
            <button
              type="button"
              onClick={() => {
                setNotesDraft(task.notesBody);
                setEditingNotes(true);
              }}
              className="border border-[#7aa2f7]/40 bg-[#7aa2f7]/10 px-2 py-0.5 text-[10px] font-medium text-[#7aa2f7] normal-case active:bg-[#7aa2f7] active:text-[#0f111a]"
            >
              [ editar nota ]
            </button>
          )}
        </div>
        {editingNotes ? (
          <div className="space-y-1.5">
            <textarea
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              rows={6}
              autoFocus
              placeholder="Escribe tus notas en Markdown..."
              className="w-full border border-[#7aa2f7] bg-[#16161e] p-2.5 font-mono text-[11px] leading-relaxed text-[#c0caf5] placeholder-[#414868] focus:outline-none"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setEditingNotes(false);
                  setNotesDraft(task.notesBody);
                }}
                className="border border-[#292e42] px-2.5 py-1 text-[10px] text-[#787c99]"
              >
                [ cancelar ]
              </button>
              <button
                type="button"
                onClick={() => {
                  onUpdateNotes(task, notesDraft);
                  setEditingNotes(false);
                }}
                className="border border-[#9ece6a] bg-[#9ece6a]/15 px-2.5 py-1 text-[10px] font-semibold text-[#9ece6a] active:bg-[#9ece6a] active:text-[#0f111a]"
              >
                [ guardar nota ]
              </button>
            </div>
          </div>
        ) : task.notesBody ? (
          <pre className="max-h-60 overflow-auto border border-[#292e42] bg-[#16161e] p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-[#a9b1d6]">
            {task.notesBody}
          </pre>
        ) : (
          <div className="border border-dashed border-[#292e42] px-2.5 py-2 text-[11px] text-[#565f89]">
            — sin notas —
          </div>
        )}
      </div>

      {/* # Subtareas interactive checklist */}
      <div>
        <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold tracking-wider text-[#7dcfff] uppercase">
          <span># Subtareas</span>
          <span className="font-normal text-[#565f89]">
            {task.subtasks.filter((s) => s.done).length}/{task.subtasks.length}
          </span>
        </div>

        {task.subtasks.length > 0 && (
          <ul className="mb-2 divide-y divide-[#1f2335] border border-[#292e42] bg-[#131520]">
            {task.subtasks.map((st) => (
              <li
                key={`${st.lineIndex}-${st.text}`}
                className="flex items-start gap-2 px-2.5 py-1.5"
              >
                <button
                  type="button"
                  onClick={() => onToggleSubtask(task, st)}
                  className={`shrink-0 text-xs font-bold ${
                    st.done ? 'text-[#9ece6a]' : 'text-[#7aa2f7]'
                  }`}
                  aria-label={st.done ? 'Desmarcar subtarea' : 'Completar subtarea'}
                >
                  {st.done ? '[✓]' : '[ ]'}
                </button>
                <button
                  type="button"
                  onClick={() => onToggleSubtask(task, st)}
                  className={`min-w-0 flex-1 text-left text-[12px] leading-snug break-words ${
                    st.done ? 'text-[#565f89] line-through' : 'text-[#c0caf5]'
                  }`}
                >
                  {st.text}
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteSubtask(task, st)}
                  className="shrink-0 px-1 text-[#414868] hover:text-[#f7768e] active:text-[#f7768e]"
                  aria-label="Eliminar subtarea"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <form
          onSubmit={handleAddSubtaskSubmit}
          className="flex items-center border border-[#292e42] bg-[#16161e] focus-within:border-[#7dcfff]"
        >
          <span className="pl-2.5 text-[11px] font-bold text-[#7dcfff]">+</span>
          <input
            type="text"
            value={newSubtask}
            onChange={(e) => setNewSubtask(e.target.value)}
            placeholder="añadir subtarea..."
            className="w-full bg-transparent px-2 py-1.5 text-[11px] text-[#c0caf5] placeholder-[#414868] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newSubtask.trim()}
            className="px-2.5 py-1.5 text-[#7dcfff] disabled:opacity-30"
            aria-label="Añadir subtarea"
          >
            <CornerDownLeft className="h-3.5 w-3.5" />
          </button>
        </form>
      </div>

      {/* Quick property editor */}
      <form
        onSubmit={handleSaveProps}
        className="space-y-2 border border-[#292e42] bg-[#131520] p-2.5"
      >
        <div className="text-[10px] font-semibold tracking-wider text-[#e0af68] uppercase">
          # Propiedades
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <label className="flex flex-col gap-1">
            <span className="text-[10px] text-[#565f89]">Fecha</span>
            <input
              type="date"
              value={fechaDraft}
              onChange={(e) => setFechaDraft(e.target.value)}
              className="border border-[#292e42] bg-[#16161e] px-2 py-1 text-[11px] text-[#c0caf5] focus:border-[#7aa2f7] focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] text-[#565f89]">Categoría</span>
            <input
              type="text"
              list={`cat-list-${task.path}`}
              value={catDraft}
              onChange={(e) => setCatDraft(e.target.value)}
              placeholder="[[MUIA.base]] o Coche"
              className="border border-[#292e42] bg-[#16161e] px-2 py-1 text-[11px] text-[#c0caf5] placeholder-[#414868] focus:border-[#7aa2f7] focus:outline-none"
            />
            <datalist id={`cat-list-${task.path}`}>
              {categorySuggestions.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] text-[#565f89]">Subcategoría</span>
            <input
              type="text"
              value={subcatDraft}
              onChange={(e) => setSubcatDraft(e.target.value)}
              placeholder="Redes Neuronales..."
              className="border border-[#292e42] bg-[#16161e] px-2 py-1 text-[11px] text-[#c0caf5] placeholder-[#414868] focus:border-[#7aa2f7] focus:outline-none"
            />
          </label>
        </div>
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => onSendToHoy(task)}
            className="border border-[#ff9e64]/50 bg-[#ff9e64]/10 px-2.5 py-1 text-[11px] font-semibold text-[#ff9e64] transition active:bg-[#ff9e64] active:text-[#0f111a]"
          >
            [ → Hoy ]
          </button>
          <button
            type="submit"
            disabled={!hasPropChanges}
            className="border border-[#7aa2f7] bg-[#7aa2f7]/15 px-2.5 py-1 text-[11px] font-semibold text-[#7aa2f7] transition active:bg-[#7aa2f7] active:text-[#0f111a] disabled:border-[#292e42] disabled:bg-transparent disabled:text-[#414868]"
          >
            [ guardar ]
          </button>
        </div>
      </form>
    </div>
  );
}

export function TareasView({
  tasks,
  today,
  searchFilter,
  expandedPath,
  onExpandedPathChange,
  onToggleEstado,
  onToggleSubtask,
  onAddSubtask,
  onDeleteSubtask,
  onUpdateProperties,
  onUpdateNotes,
  onSendToHoy,
  onCreateTask,
  isSyncing,
}: TareasViewProps) {
  const [subView, setSubView] = useState<SubView>('por_hacer');
  const [selectedCategory, setSelectedCategory] = useState<string>('Todas');

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newFecha, setNewFecha] = useState('');
  const [newCategoria, setNewCategoria] = useState('');
  const [newSubcategoria, setNewSubcategoria] = useState('');
  const [creating, setCreating] = useState(false);

  // If external navigation requests expanding a specific task, ensure it isn't hidden by category filter
  useEffect(() => {
    if (!expandedPath) return;
    const target = tasks.find((t) => t.path === expandedPath);
    if (!target) return;
    if (target.estado && subView !== 'todas') {
      setSubView('todas');
    } else if (target.isMuia && subView === 'no_muia') {
      setSubView('por_hacer');
    }
    if (selectedCategory !== 'Todas' && target.categoriaLabel !== selectedCategory) {
      setSelectedCategory('Todas');
    }
  }, [expandedPath, tasks, subView, selectedCategory]);

  // Dynamic category pills from existing categoriaLabel values
  const categoryPills = useMemo(() => {
    const labels = new Set<string>();
    for (const t of tasks) {
      if (t.categoriaLabel) labels.add(t.categoriaLabel);
    }
    const sorted = Array.from(labels).sort((a, b) =>
      a.localeCompare(b, 'es', { sensitivity: 'base' })
    );
    return ['Todas', ...sorted];
  }, [tasks]);

  // Raw category values for <datalist> suggestions (always includes [[MUIA.base]])
  const categorySuggestions = useMemo(() => {
    const set = new Set<string>(['[[MUIA.base]]']);
    for (const t of tasks) {
      if (t.categoriaRaw) set.add(t.categoriaRaw);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    const list = tasks.filter((t) => {
      if (subView === 'por_hacer' && t.estado) return false;
      if (subView === 'no_muia' && (t.estado || t.isMuia)) return false;
      if (selectedCategory !== 'Todas' && t.categoriaLabel !== selectedCategory) return false;
      if (q) {
        const hay = `${t.name} ${t.categoriaLabel} ${t.subcategoria} ${t.notesBody}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return sortBaseTasks(list);
  }, [tasks, subView, selectedCategory, searchFilter]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newName.trim().replace(/\.md$/i, '').replace(/[/\\]/g, '-');
    if (!cleanName || creating) return;
    setCreating(true);
    try {
      await onCreateTask({
        name: cleanName,
        fecha: newFecha.trim(),
        categoria: newCategoria.trim(),
        subcategoria: newSubcategoria.trim(),
      });
      setNewName('');
      setNewFecha('');
      setNewCategoria('');
      setNewSubcategoria('');
      setShowCreateForm(false);
    } finally {
      setCreating(false);
    }
  };

  const subViews: { id: SubView; label: string }[] = [
    { id: 'por_hacer', label: '[ POR HACER ]' },
    { id: 'no_muia', label: '[ NO MUIA ]' },
    { id: 'todas', label: '[ TODAS ]' },
  ];

  return (
    <div className="space-y-3">
      {/* Sub-view tabs + New Task toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {subViews.map((sv) => (
            <button
              key={sv.id}
              type="button"
              onClick={() => setSubView(sv.id)}
              className={`border px-2 py-1 text-[10px] font-semibold tracking-wider transition ${
                subView === sv.id
                  ? 'border-[#7aa2f7] bg-[#7aa2f7]/15 text-[#7aa2f7]'
                  : 'border-[#292e42] bg-[#131520] text-[#565f89] hover:text-[#a9b1d6]'
              }`}
            >
              {sv.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowCreateForm((v) => !v)}
          className={`flex items-center gap-1 border px-2 py-1 text-[10px] font-semibold tracking-wider uppercase transition ${
            showCreateForm
              ? 'border-[#f7768e]/50 bg-[#f7768e]/10 text-[#f7768e]'
              : 'border-[#9ece6a]/50 bg-[#9ece6a]/10 text-[#9ece6a] hover:bg-[#9ece6a]/20'
          }`}
        >
          {showCreateForm ? <X className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
          {showCreateForm ? 'cerrar' : 'Nueva tarea'}
        </button>
      </div>

      {/* Compact + Nueva tarea form */}
      {showCreateForm && (
        <form
          onSubmit={(e) => void handleCreateSubmit(e)}
          className="space-y-2 border border-[#9ece6a]/40 bg-[#131520] p-3 text-xs"
        >
          <div className="text-[10px] font-semibold tracking-wider text-[#9ece6a] uppercase">
            # Nueva nota en Archivos/Tareas/
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-[10px] text-[#565f89]">Nombre *</span>
              <input
                type="text"
                required
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Ej: Práctica Redes Neuronales"
                className="border border-[#292e42] bg-[#16161e] px-2.5 py-1.5 text-xs text-[#c0caf5] placeholder-[#414868] focus:border-[#9ece6a] focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-[#565f89]">Fecha</span>
              <input
                type="date"
                value={newFecha}
                onChange={(e) => setNewFecha(e.target.value)}
                className="border border-[#292e42] bg-[#16161e] px-2 py-1.5 text-xs text-[#c0caf5] focus:border-[#9ece6a] focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-[#565f89]">Categoría</span>
              <input
                type="text"
                list="new-task-cat-list"
                value={newCategoria}
                onChange={(e) => setNewCategoria(e.target.value)}
                placeholder="[[MUIA.base]], Coche, Otros..."
                className="border border-[#292e42] bg-[#16161e] px-2 py-1.5 text-xs text-[#c0caf5] placeholder-[#414868] focus:border-[#9ece6a] focus:outline-none"
              />
              <datalist id="new-task-cat-list">
                {categorySuggestions.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="text-[10px] text-[#565f89]">Subcategoría</span>
              <input
                type="text"
                value={newSubcategoria}
                onChange={(e) => setNewSubcategoria(e.target.value)}
                placeholder="Redes Neuronales, Taller..."
                className="border border-[#292e42] bg-[#16161e] px-2 py-1.5 text-xs text-[#c0caf5] placeholder-[#414868] focus:border-[#9ece6a] focus:outline-none"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="border border-[#292e42] px-2.5 py-1 text-[11px] text-[#787c99]"
            >
              cancelar
            </button>
            <button
              type="submit"
              disabled={!newName.trim() || creating}
              className="border border-[#9ece6a] bg-[#9ece6a]/15 px-3 py-1 text-[11px] font-semibold text-[#9ece6a] disabled:opacity-40"
            >
              {creating ? 'creando...' : '[ crear ]'}
            </button>
          </div>
        </form>
      )}

      {/* Dynamic category filter pills */}
      {categoryPills.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
          {categoryPills.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`shrink-0 border px-2 py-0.5 text-[10px] transition ${
                  active
                    ? 'border-[#bb9af7] bg-[#bb9af7]/15 font-semibold text-[#bb9af7]'
                    : 'border-[#292e42] bg-[#131520] text-[#787c99] hover:text-[#c0caf5]'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>
      )}

      {/* Task list */}
      {filteredTasks.length === 0 ? (
        <div className="mt-6 border border-dashed border-[#292e42] p-6 text-center text-xs text-[#565f89]">
          {isSyncing
            ? '↻ sincronizando Archivos/Tareas/...'
            : '— sin tareas en esta vista —'}
        </div>
      ) : (
        <section className="border border-[#292e42] bg-[#131520]">
          <div className="flex items-center justify-between border-b border-[#292e42] bg-[#161826] px-3 py-1.5">
            <span className="text-[11px] font-semibold tracking-wider text-[#bb9af7] uppercase">
              # TAREAS.base
            </span>
            <span className="text-[10px] text-[#565f89]">{filteredTasks.length} notas</span>
          </div>

          <ul className="divide-y divide-[#1f2335]">
            {filteredTasks.map((task) => {
              const isExpanded = expandedPath === task.path;
              const countdown = formatCountdown(task.fechaDate, today);
              const subTotal = task.subtasks.length;
              const subDone = task.subtasks.filter((s) => s.done).length;
              const catPillText = [task.categoriaLabel, task.subcategoria]
                .filter(Boolean)
                .join(' · ');

              const countdownClass =
                countdown?.tone === 'overdue'
                  ? 'border-[#f7768e]/50 bg-[#f7768e]/10 text-[#f7768e]'
                  : countdown?.tone === 'soon'
                    ? 'border-[#e0af68]/50 bg-[#e0af68]/10 text-[#e0af68]'
                    : 'border-[#7aa2f7]/40 bg-[#7aa2f7]/10 text-[#7aa2f7]';

              return (
                <li
                  key={task.path}
                  className={task.estado ? 'bg-[#0f111a]/40' : ''}
                >
                  <div className="flex items-start gap-2 px-3 py-2.5 transition-colors active:bg-[#1f2335]">
                    <button
                      type="button"
                      onClick={() => onToggleEstado(task)}
                      aria-label={task.estado ? 'Reabrir tarea' : 'Completar tarea'}
                      className={`-ml-1 shrink-0 px-1 py-0.5 text-sm font-bold tracking-tight transition ${
                        task.estado ? 'text-[#9ece6a]' : 'text-[#7aa2f7]'
                      }`}
                    >
                      {task.estado ? '[✓]' : '[ ]'}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onExpandedPathChange(isExpanded ? null : task.path)
                      }
                      className="min-w-0 flex-1 py-0.5 text-left"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={`text-[13px] leading-snug break-words ${
                            task.estado
                              ? 'text-[#565f89] line-through'
                              : 'font-medium text-[#c0caf5]'
                          }`}
                        >
                          {task.name}
                        </span>
                        <span className="shrink-0 pt-0.5 text-[10px] text-[#565f89]">
                          {isExpanded ? '▾' : '▸'}
                        </span>
                      </div>

                      {(countdown || catPillText || subTotal > 0) && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                          {countdown && (
                            <span className={`border px-1.5 py-0.5 ${countdownClass}`}>
                              {countdown.label}
                            </span>
                          )}
                          {catPillText && (
                            <span
                              className={`border px-1.5 py-0.5 ${
                                task.isMuia
                                  ? 'border-[#bb9af7]/40 bg-[#bb9af7]/10 text-[#bb9af7]'
                                  : 'border-[#7dcfff]/40 bg-[#7dcfff]/10 text-[#7dcfff]'
                              }`}
                            >
                              {catPillText}
                            </span>
                          )}
                          {subTotal > 0 && (
                            <span className="border border-[#292e42] bg-[#16161e] px-1.5 py-0.5 text-[#a9b1d6]">
                              {subDone}/{subTotal}
                            </span>
                          )}
                        </div>
                      )}
                    </button>
                  </div>

                  {isExpanded && (
                    <TaskDetailPanel
                      task={task}
                      categorySuggestions={categorySuggestions}
                      onToggleSubtask={onToggleSubtask}
                      onAddSubtask={onAddSubtask}
                      onDeleteSubtask={onDeleteSubtask}
                      onUpdateProperties={onUpdateProperties}
                      onUpdateNotes={onUpdateNotes}
                      onSendToHoy={onSendToHoy}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
