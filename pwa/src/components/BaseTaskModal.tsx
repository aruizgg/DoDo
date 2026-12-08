import { useEffect, useState } from 'react';
import { CornerDownLeft, X } from 'lucide-react';
import { formatCountdown, type BaseTask } from '../lib/baseTasks';
import type { TaskItem } from '../lib/markdown';

interface BaseTaskModalProps {
  task: BaseTask;
  today: string;
  onClose: () => void;
  onToggleEstado: (task: BaseTask) => void;
  onToggleSubtask: (task: BaseTask, subtask: TaskItem) => void;
  onAddSubtask: (task: BaseTask, text: string) => void;
  onDeleteSubtask: (task: BaseTask, subtask: TaskItem) => void;
  onUpdateNotes: (task: BaseTask, newNotes: string) => void;
  onSendSubtaskToToday?: (task: BaseTask, subtask: TaskItem) => void;
  isSubtaskInToday?: (task: BaseTask, subtask: TaskItem) => boolean;
}

export function BaseTaskModal({
  task,
  today,
  onClose,
  onToggleEstado,
  onToggleSubtask,
  onAddSubtask,
  onDeleteSubtask,
  onUpdateNotes,
  onSendSubtaskToToday,
  isSubtaskInToday,
}: BaseTaskModalProps) {
  const [newSubtask, setNewSubtask] = useState('');
  const [editingNotes, setEditingNotes] = useState(false);
  const [notesDraft, setNotesDraft] = useState(task.notesBody);

  useEffect(() => {
    setNotesDraft(task.notesBody);
  }, [task.path, task.notesBody]);

  const countdown = formatCountdown(task.fechaDate, today);

  const handleAddSub = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newSubtask.trim();
    if (!trimmed) return;
    onAddSubtask(task, trimmed);
    setNewSubtask('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-2 font-mono backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85dvh] w-full max-w-lg flex-col border border-[#ff9e64]/60 bg-[#0f111a] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-[#292e42] bg-[#16161e] px-3.5 py-2.5">
          <div className="flex min-w-0 items-start gap-2">
            <button
              type="button"
              onClick={() => onToggleEstado(task)}
              className={`mt-0.5 shrink-0 text-sm font-bold ${
                task.estado ? 'text-[#9ece6a]' : 'text-[#ff9e64]'
              }`}
              aria-label={task.estado ? 'Reabrir tarea' : 'Completar tarea'}
            >
              {task.estado ? '[✓]' : '[ ]'}
            </button>
            <div className="min-w-0">
              <h2
                className={`text-sm font-bold break-words ${
                  task.estado ? 'text-[#565f89] line-through' : 'text-[#ff9e64]'
                }`}
              >
                {task.name}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                {countdown && (
                  <span
                    className={`border px-1.5 py-0.5 ${
                      countdown.tone === 'overdue'
                        ? 'border-[#f7768e]/50 bg-[#f7768e]/10 text-[#f7768e]'
                        : countdown.tone === 'soon'
                          ? 'border-[#e0af68]/50 bg-[#e0af68]/10 text-[#e0af68]'
                          : 'border-[#7aa2f7]/40 bg-[#7aa2f7]/10 text-[#7aa2f7]'
                    }`}
                  >
                    {countdown.label}
                  </span>
                )}
                {task.categoriaLabel && (
                  <span className="border border-[#bb9af7]/40 bg-[#bb9af7]/10 px-1.5 py-0.5 text-[#bb9af7]">
                    {task.categoriaLabel}
                    {task.subcategoria ? ` · ${task.subcategoria}` : ''}
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 p-1 text-[#565f89] hover:text-[#c0caf5]"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-3.5 text-xs">
          {/* # Notas */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold tracking-wider text-[#7aa2f7] uppercase">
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
                  [ editar ]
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
                    [ guardar ]
                  </button>
                </div>
              </div>
            ) : task.notesBody ? (
              <pre className="max-h-56 overflow-auto border border-[#292e42] bg-[#16161e] p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-[#a9b1d6]">
                {task.notesBody}
              </pre>
            ) : (
              <div className="border border-dashed border-[#292e42] px-2.5 py-2 text-[11px] text-[#565f89]">
                — sin notas —
              </div>
            )}
          </div>

          {/* # Subtareas */}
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
                    {onSendSubtaskToToday &&
                      (isSubtaskInToday?.(task, st) ? (
                        <span className="shrink-0 border border-[#e0af68]/30 bg-[#e0af68]/10 px-1.5 py-0.5 text-[9px] text-[#e0af68]">
                          en Hoy
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onSendSubtaskToToday(task, st)}
                          className="shrink-0 border border-[#e0af68]/40 bg-[#e0af68]/10 px-1.5 py-0.5 text-[9px] font-semibold text-[#e0af68] active:bg-[#e0af68] active:text-[#0f111a]"
                          aria-label="Añadir subtarea a Hoy"
                        >
                          +Hoy
                        </button>
                      ))}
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
              onSubmit={handleAddSub}
              className="flex items-center border border-[#292e42] bg-[#16161e] focus-within:border-[#7dcfff]"
            >
              <span className="pl-2.5 text-xs font-bold text-[#7dcfff]">+</span>
              <input
                type="text"
                value={newSubtask}
                onChange={(e) => setNewSubtask(e.target.value)}
                placeholder="añadir subtarea..."
                className="flex-1 bg-transparent px-2 py-2 text-xs text-[#c0caf5] placeholder-[#414868] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!newSubtask.trim()}
                className="border-l border-[#292e42] px-2.5 py-2 text-[#7dcfff] disabled:text-[#3b4261]"
                aria-label="Añadir subtarea"
              >
                <CornerDownLeft className="h-3.5 w-3.5" />
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
