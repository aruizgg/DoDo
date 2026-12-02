import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  Pencil,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  X,
  CornerDownLeft,
} from 'lucide-react';
import { SettingsModal } from './components/SettingsModal';
import {
  fetchRemoteFile,
  fetchRemoteFileIfModified,
  syncOpsWithGitHub,
  type GitHubConfig,
} from './lib/github';
import { MarkdownDocument, taskToRef, type TaskItem, type TaskOp } from './lib/markdown';
import {
  isConfigValid,
  loadCache,
  loadConfig,
  loadQueue,
  saveCache,
  saveConfig,
  saveQueue,
} from './lib/storage';
import { parseTaskDisplay } from './lib/taskDisplay';

type SyncState = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

export function App() {
  const [cfg, setCfg] = useState<GitHubConfig>(() => loadConfig());
  const [showSettings, setShowSettings] = useState<boolean>(() => !isConfigValid(loadConfig()));

  const [baseContent, setBaseContent] = useState<string>(() => loadCache()?.content || '');
  const [baseSha, setBaseSha] = useState<string>(() => loadCache()?.sha || '');
  const [pendingOps, setPendingOps] = useState<TaskOp[]>(() => loadQueue());

  const [syncState, setSyncState] = useState<SyncState>('idle');
  const [syncError, setSyncError] = useState<string>('');
  const [isOnline, setIsOnline] = useState<boolean>(() => navigator.onLine);

  const [hideDone, setHideDone] = useState<boolean>(false);
  const [filter, setFilter] = useState<string>('');
  const [showSearch, setShowSearch] = useState<boolean>(false);
  const [activeSection, setActiveSection] = useState<string>('__ALL__');

  const [newTaskText, setNewTaskText] = useState<string>('');
  const [newTaskSection, setNewTaskSection] = useState<string>('');

  const [editingLine, setEditingLine] = useState<number | null>(null);
  const [editingText, setEditingText] = useState<string>('');

  const syncInFlightRef = useRef<boolean>(false);
  const bgPollingRef = useRef<boolean>(false);
  const etagRef = useRef<string | undefined>(undefined);
  const debounceTimerRef = useRef<number | null>(null);
  const pendingOpsRef = useRef<TaskOp[]>(pendingOps);
  const baseContentRef = useRef<string>(baseContent);
  const baseShaRef = useRef<string>(baseSha);

  pendingOpsRef.current = pendingOps;
  baseContentRef.current = baseContent;
  baseShaRef.current = baseSha;

  const doc = useMemo(() => {
    const parsed = MarkdownDocument.parse(baseContent);
    if (pendingOps.length > 0) {
      parsed.applyOps(pendingOps);
    }
    return parsed;
  }, [baseContent, pendingOps]);

  const allTasks = useMemo(() => doc.tasks(), [doc]);
  const sections = useMemo(() => doc.sections(), [doc]);

  useEffect(() => {
    if (!newTaskSection && sections.length > 0) {
      setNewTaskSection(sections[0]);
    }
  }, [sections, newTaskSection]);

  const flushQueue = useCallback(
    async (activeCfg: GitHubConfig = cfg) => {
      if (!isConfigValid(activeCfg) || syncInFlightRef.current) return;
      if (!navigator.onLine) {
        setSyncState('offline');
        return;
      }

      const opsToSync = [...pendingOpsRef.current];
      syncInFlightRef.current = true;
      setSyncState('syncing');
      setSyncError('');

      try {
        if (opsToSync.length === 0) {
          const remote = await fetchRemoteFile(activeCfg);
          setBaseContent(remote.content);
          setBaseSha(remote.sha);
          etagRef.current = remote.etag;
          saveCache({ content: remote.content, sha: remote.sha, updatedAt: Date.now() });
          setSyncState('synced');
        } else {
          const updated = await syncOpsWithGitHub(
            activeCfg,
            baseContentRef.current,
            baseShaRef.current,
            opsToSync
          );
          const remaining = pendingOpsRef.current.slice(opsToSync.length);
          setBaseContent(updated.content);
          setBaseSha(updated.sha);
          etagRef.current = undefined;
          setPendingOps(remaining);
          saveCache({ content: updated.content, sha: updated.sha, updatedAt: Date.now() });
          saveQueue(remaining);

          if (remaining.length > 0) {
            syncInFlightRef.current = false;
            void flushQueue(activeCfg);
            return;
          }
          setSyncState('synced');
        }
      } catch (err) {
        setSyncState(navigator.onLine ? 'error' : 'offline');
        setSyncError(err instanceof Error ? err.message : 'sync failed');
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [cfg]
  );

  useEffect(() => {
    if (isConfigValid(cfg)) {
      void flushQueue(cfg);
    }
  }, [cfg, flushQueue]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      void flushQueue();
    };
    const onOffline = () => {
      setIsOnline(false);
      setSyncState('offline');
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && isConfigValid(cfg)) {
        void flushQueue();
      }
    };

    const intervalId = window.setInterval(async () => {
      if (
        document.visibilityState !== 'visible' ||
        !navigator.onLine ||
        !isConfigValid(cfg) ||
        syncInFlightRef.current ||
        bgPollingRef.current ||
        pendingOpsRef.current.length > 0
      ) {
        return;
      }
      bgPollingRef.current = true;
      try {
        const remote = await fetchRemoteFileIfModified(cfg, etagRef.current);
        if (remote && remote.sha !== baseShaRef.current) {
          setBaseContent(remote.content);
          setBaseSha(remote.sha);
          etagRef.current = remote.etag;
          saveCache({ content: remote.content, sha: remote.sha, updatedAt: Date.now() });
          setSyncState('synced');
        } else if (remote?.etag) {
          etagRef.current = remote.etag;
        }
      } catch {
        // Silent background poll
      } finally {
        bgPollingRef.current = false;
      }
    }, 5000);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [cfg, flushQueue]);

  const enqueueOp = useCallback(
    (op: TaskOp) => {
      setPendingOps((prev) => {
        const next = [...prev, op];
        saveQueue(next);
        return next;
      });

      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        void flushQueue();
      }, 900);
    },
    [flushQueue]
  );

  const handleToggle = (task: TaskItem) => {
    enqueueOp({
      kind: 'toggle',
      target: taskToRef(task),
      done: !task.done,
    });
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const text = newTaskText.trim();
    if (!text) return;
    const targetSec =
      activeSection !== '__ALL__' ? activeSection : newTaskSection || sections[0] || '';
    enqueueOp({
      kind: 'add',
      target: { section: targetSec, text: '', occurrence: 0 },
      newText: text,
      done: false,
    });
    setNewTaskText('');
  };

  const startEdit = (task: TaskItem) => {
    setEditingLine(task.lineIndex);
    setEditingText(task.text);
  };

  const commitEdit = (task: TaskItem) => {
    const trimmed = editingText.trim();
    setEditingLine(null);
    if (!trimmed || trimmed === task.text) return;
    enqueueOp({
      kind: 'edit',
      target: taskToRef(task),
      newText: trimmed,
    });
  };

  const handleDelete = (task: TaskItem) => {
    setEditingLine(null);
    enqueueOp({
      kind: 'delete',
      target: taskToRef(task),
    });
  };

  const visibleTasks = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return allTasks.filter((t) => {
      if (hideDone && t.done) return false;
      if (activeSection !== '__ALL__' && t.section !== activeSection) return false;
      if (q && !t.text.toLowerCase().includes(q) && !t.section.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [allTasks, hideDone, activeSection, filter]);

  const groupedTasks = useMemo(() => {
    const groups: { section: string; items: TaskItem[] }[] = [];
    for (const task of visibleTasks) {
      const last = groups[groups.length - 1];
      if (last && last.section === task.section) {
        last.items.push(task);
      } else {
        groups.push({ section: task.section, items: [task] });
      }
    }
    return groups;
  }, [visibleTasks]);

  const totalCount = allTasks.length;
  const doneCount = allTasks.filter((t) => t.done).length;
  const pendingCount = totalCount - doneCount;
  const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  const handleSaveConfig = (nextCfg: GitHubConfig) => {
    saveConfig(nextCfg);
    setCfg(nextCfg);
    setShowSettings(false);
    setBaseSha('');
    etagRef.current = undefined;
    void flushQueue(nextCfg);
  };

  const syncDotColor =
    syncState === 'error'
      ? 'bg-[#f7768e]'
      : !isOnline || syncState === 'offline'
        ? 'bg-[#e0af68]'
        : syncState === 'syncing'
          ? 'bg-[#7aa2f7] animate-pulse'
          : 'bg-[#9ece6a]';

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col bg-[#0f111a] font-mono text-[#c0caf5]">
      {/* Omarchy / Waybar-style top statusline */}
      <header className="sticky top-0 z-20 border-b border-[#292e42] bg-[#0f111a]/95 backdrop-blur-sm">
        <div className="flex items-center justify-between gap-2 px-3.5 pt-3 pb-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className={`h-2 w-2 shrink-0 ${syncDotColor}`} />
            <span className="text-xs font-bold text-[#7aa2f7]">❯</span>
            <h1 className="truncate text-sm font-semibold tracking-tight text-[#c0caf5]">
              {cfg.path || '_ToDo.md'}
            </h1>
            {pendingOps.length > 0 && (
              <span className="border border-[#e0af68]/50 bg-[#e0af68]/10 px-1.5 py-0.5 text-[10px] text-[#e0af68]">
                +{pendingOps.length}
              </span>
            )}
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setShowSearch((s) => !s)}
              className={`p-1.5 transition ${
                showSearch || filter ? 'text-[#7aa2f7]' : 'text-[#565f89] hover:text-[#c0caf5]'
              }`}
              aria-label="Buscar"
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setHideDone((h) => !h)}
              className={`p-1.5 transition ${
                hideDone ? 'text-[#7aa2f7]' : 'text-[#565f89] hover:text-[#c0caf5]'
              }`}
              aria-label={hideDone ? 'Mostrar completadas' : 'Ocultar completadas'}
            >
              {hideDone ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => void flushQueue()}
              disabled={syncState === 'syncing'}
              className="p-1.5 text-[#565f89] hover:text-[#c0caf5] disabled:opacity-40"
              aria-label="Sincronizar"
            >
              <RefreshCw
                className={`h-4 w-4 ${syncState === 'syncing' ? 'animate-spin text-[#7aa2f7]' : ''}`}
              />
            </button>
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="p-1.5 text-[#565f89] hover:text-[#c0caf5]"
              aria-label="Ajustes"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Metrics + 2px terminal progress line */}
        <div className="px-3.5 pb-2">
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-[#565f89]">
            <span>
              <span className="text-[#c0caf5]">{pendingCount}</span> open ·{' '}
              <span className="text-[#9ece6a]">{doneCount}</span> done
            </span>
            <span>{progressPct}%</span>
          </div>
          <div className="h-[2px] w-full bg-[#1f2335]">
            <div
              className="h-full bg-[#9ece6a] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Search prompt */}
        {showSearch && (
          <div className="flex items-center gap-2 border-t border-[#292e42] bg-[#16161e] px-3.5 py-2">
            <span className="text-xs font-bold text-[#7aa2f7]">/</span>
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="filtrar tareas..."
              autoFocus
              className="w-full bg-transparent text-xs text-[#c0caf5] placeholder-[#414868] focus:outline-none"
            />
            {filter && (
              <button
                type="button"
                onClick={() => setFilter('')}
                className="text-[#565f89] hover:text-[#c0caf5]"
                aria-label="Limpiar búsqueda"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        {/* tmux / Neovim buffer-style section tabs */}
        {sections.length > 1 && (
          <div className="flex overflow-x-auto border-t border-[#1f2335] px-2 [scrollbar-width:none]">
            <button
              type="button"
              onClick={() => setActiveSection('__ALL__')}
              className={`shrink-0 border-b-2 px-3 py-2 text-[11px] font-medium tracking-wider uppercase transition ${
                activeSection === '__ALL__'
                  ? 'border-[#7aa2f7] text-[#7aa2f7]'
                  : 'border-transparent text-[#565f89] hover:text-[#a9b1d6]'
              }`}
            >
              all
            </button>
            {sections.map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => setActiveSection(sec)}
                className={`shrink-0 border-b-2 px-3 py-2 text-[11px] font-medium tracking-wider uppercase transition ${
                  activeSection === sec
                    ? 'border-[#7aa2f7] text-[#7aa2f7]'
                    : 'border-transparent text-[#565f89] hover:text-[#a9b1d6]'
                }`}
              >
                {sec}
              </button>
            ))}
          </div>
        )}

        {/* Error / offline banner */}
        {(syncState === 'error' || !isOnline || syncState === 'offline') && (
          <div
            className={`border-t px-3.5 py-1.5 text-[11px] ${
              syncState === 'error'
                ? 'border-[#f7768e]/30 bg-[#f7768e]/10 text-[#f7768e]'
                : 'border-[#e0af68]/30 bg-[#e0af68]/10 text-[#e0af68]'
            }`}
          >
            {syncState === 'error'
              ? `ERR: ${syncError}`
              : 'OFFLINE: cambios en cola local, se sincronizarán al volver'}
          </div>
        )}
      </header>

      {/* Main Terminal List */}
      <main className="flex-1 px-3 py-3 pb-28">
        {groupedTasks.length === 0 ? (
          <div className="mt-12 border border-dashed border-[#292e42] p-6 text-center text-xs text-[#565f89]">
            {syncState === 'syncing' ? '↻ sincronizando con github...' : '— sin tareas —'}
          </div>
        ) : (
          <div className="space-y-4">
            {groupedTasks.map((group) => {
              const groupPending = group.items.filter((i) => !i.done).length;
              return (
                <section
                  key={group.section || '__root__'}
                  className="border border-[#292e42] bg-[#131520]"
                >
                  {/* Section header bar */}
                  {group.section && (
                    <div className="flex items-center justify-between border-b border-[#292e42] bg-[#161826] px-3 py-1.5">
                      <span className="text-[11px] font-semibold tracking-wider text-[#e0af68] uppercase">
                        # {group.section}
                      </span>
                      <span className="text-[10px] text-[#565f89]">
                        {groupPending}/{group.items.length}
                      </span>
                    </div>
                  )}

                  {/* Crisp divided task rows */}
                  <ul className="divide-y divide-[#1f2335]">
                    {group.items.map((task, idx) => {
                      const indentLevel = Math.min(
                        3,
                        Math.floor(task.indent.replace(/\t/g, '  ').length / 2)
                      );
                      const nextTask = group.items[idx + 1];
                      const nextIndent = nextTask
                        ? Math.min(3, Math.floor(nextTask.indent.replace(/\t/g, '  ').length / 2))
                        : 0;
                      const isLastChild = indentLevel > 0 && nextIndent < indentLevel;

                      const isEditing = editingLine === task.lineIndex;
                      const display = parseTaskDisplay(task.text, task.done);

                      return (
                        <li
                          key={`${task.lineIndex}-${task.text}`}
                          className={`group flex items-start gap-2 px-3 py-2.5 transition-colors active:bg-[#1f2335] ${
                            task.done ? 'bg-[#0f111a]/40' : ''
                          }`}
                        >
                          {/* Tree branch connector for subtasks */}
                          {indentLevel > 0 && (
                            <span
                              style={{ paddingLeft: `${(indentLevel - 1) * 14}px` }}
                              className="mt-0.5 select-none text-xs text-[#3b4261]"
                            >
                              {isLastChild ? '└─' : '├─'}
                            </span>
                          )}

                          {/* Terminal monospace checkbox [ ] / [x] with generous tap target */}
                          <button
                            type="button"
                            onClick={() => handleToggle(task)}
                            aria-label={task.done ? 'Desmarcar tarea' : 'Completar tarea'}
                            className={`-ml-1 shrink-0 px-1 py-0.5 text-sm font-bold tracking-tight transition ${
                              task.done ? 'text-[#9ece6a]' : 'text-[#7aa2f7]'
                            }`}
                          >
                            {task.done ? '[✓]' : '[ ]'}
                          </button>

                          {/* Task text or inline editor */}
                          {isEditing ? (
                            <div className="flex flex-1 flex-col gap-2 py-0.5">
                              <input
                                type="text"
                                value={editingText}
                                onChange={(e) => setEditingText(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') commitEdit(task);
                                  if (e.key === 'Escape') setEditingLine(null);
                                }}
                                autoFocus
                                className="w-full border border-[#7aa2f7] bg-[#0f111a] px-2 py-1.5 text-xs text-[#c0caf5] focus:outline-none"
                              />
                              <div className="flex items-center justify-between text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => handleDelete(task)}
                                  className="flex items-center gap-1 border border-[#f7768e]/40 px-2 py-1 text-[#f7768e] active:bg-[#f7768e]/20"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  del
                                </button>
                                <div className="flex gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingLine(null)}
                                    className="border border-[#292e42] px-2 py-1 text-[#787c99]"
                                  >
                                    esc
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => commitEdit(task)}
                                    className="border border-[#7aa2f7] bg-[#7aa2f7]/15 px-2.5 py-1 font-semibold text-[#7aa2f7]"
                                  >
                                    save
                                  </button>
                                </div>
                              </div>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggle(task)}
                                className="min-w-0 flex-1 py-0.5 text-left"
                              >
                                <div
                                  className={`text-[13px] leading-snug break-words ${
                                    task.done ? 'text-[#565f89] line-through' : 'text-[#c0caf5]'
                                  }`}
                                >
                                  {display.segments.map((seg, i) =>
                                    seg.bold ? (
                                      <strong
                                        key={i}
                                        className={
                                          task.done
                                            ? 'font-semibold text-[#565f89]'
                                            : 'font-bold text-[#e2e8f0]'
                                        }
                                      >
                                        {seg.text}
                                      </strong>
                                    ) : (
                                      <span key={i}>{seg.text}</span>
                                    )
                                  )}
                                </div>

                                {/* Clean terminal metadata badges */}
                                {(display.dueDate ||
                                  display.recurrence ||
                                  display.doneDate ||
                                  display.tags.length > 0) && (
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                                    {display.dueDate && (
                                      <span
                                        className={`border px-1.5 py-0.5 ${
                                          display.isOverdue
                                            ? 'border-[#f7768e]/50 bg-[#f7768e]/10 text-[#f7768e]'
                                            : 'border-[#7aa2f7]/40 bg-[#7aa2f7]/10 text-[#7aa2f7]'
                                        }`}
                                      >
                                        due:{display.dueDate}
                                      </span>
                                    )}
                                    {display.recurrence && (
                                      <span className="border border-[#bb9af7]/40 bg-[#bb9af7]/10 px-1.5 py-0.5 text-[#bb9af7]">
                                        ↻ {display.recurrence}
                                      </span>
                                    )}
                                    {display.doneDate && (
                                      <span className="text-[#565f89]">
                                        ✓ {display.doneDate}
                                      </span>
                                    )}
                                    {display.tags.map((tag) => (
                                      <span key={tag} className="text-[#7dcfff]">
                                        {tag}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={() => startEdit(task)}
                                className="shrink-0 p-1 text-[#3b4261] hover:text-[#a9b1d6] active:text-[#7aa2f7]"
                                aria-label="Editar tarea"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </main>

      {/* Fixed Bottom Neovim-style Command Prompt */}
      <form
        onSubmit={handleAdd}
        className="safe-bottom fixed inset-x-0 bottom-0 z-20 mx-auto max-w-xl border-t border-[#292e42] bg-[#0f111a]/95 px-3 pt-2 backdrop-blur-sm"
      >
        {sections.length > 0 && activeSection === '__ALL__' && (
          <div className="mb-1.5 flex items-center gap-2 text-[10px] text-[#565f89]">
            <span>target:</span>
            <select
              value={newTaskSection}
              onChange={(e) => setNewTaskSection(e.target.value)}
              className="border border-[#292e42] bg-[#16161e] px-1.5 py-0.5 text-[11px] text-[#e0af68] focus:border-[#7aa2f7] focus:outline-none"
            >
              {sections.map((s) => (
                <option key={s} value={s}>
                  # {s}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="flex items-center border border-[#292e42] bg-[#16161e] focus-within:border-[#7aa2f7]">
          <span className="pl-3 text-xs font-bold text-[#7aa2f7]">❯</span>
          <input
            type="text"
            value={newTaskText}
            onChange={(e) => setNewTaskText(e.target.value)}
            placeholder="nueva tarea..."
            className="flex-1 bg-transparent px-2.5 py-2.5 text-xs text-[#c0caf5] placeholder-[#414868] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newTaskText.trim()}
            className="flex h-9 items-center gap-1 border-l border-[#292e42] px-3 text-xs font-semibold text-[#7aa2f7] transition active:bg-[#7aa2f7] active:text-[#0f111a] disabled:text-[#3b4261]"
            aria-label="Añadir tarea"
          >
            <CornerDownLeft className="h-3.5 w-3.5" />
          </button>
        </div>
      </form>

      {showSettings && (
        <SettingsModal
          initial={cfg}
          canClose={isConfigValid(cfg)}
          onSave={handleSaveConfig}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}
export default App;
