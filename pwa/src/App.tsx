import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  CloudOff,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  X,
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

  // Derived document = cached/remote base + local pending ops applied optimistically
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
        setSyncError(err instanceof Error ? err.message : 'Error de sincronización');
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [cfg]
  );

  // Initial load & online/visibility listeners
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

    // Silent 5-second background auto-sync using ETag (304 Not Modified = 0 quota cost)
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
        // Silent background poll: ignore transient network errors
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

  const pendingCount = allTasks.filter((t) => !t.done).length;
  const doneCount = allTasks.length - pendingCount;

  const handleSaveConfig = (nextCfg: GitHubConfig) => {
    saveConfig(nextCfg);
    setCfg(nextCfg);
    setShowSettings(false);
    setBaseSha('');
    void flushQueue(nextCfg);
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col bg-[#1a1b26] text-[#c0caf5]">
      {/* Sticky Header */}
      <header className="sticky top-0 z-20 border-b border-[#292e42] bg-[#1a1b26]/95 px-4 pt-3 pb-2.5 backdrop-blur-md">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold tracking-tight text-[#c0caf5]">
              {cfg.path || '_ToDo.md'}
            </h1>
            <div className="mt-0.5 flex items-center gap-2 text-xs text-[#a9b1d6]">
              <span>
                {pendingCount} pendientes · {doneCount} hechas
              </span>
              {pendingOps.length > 0 && (
                <span className="rounded-full bg-[#e0af68]/20 px-1.5 py-0.5 text-[10px] font-medium text-[#e0af68]">
                  {pendingOps.length} en cola
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowSearch((s) => !s)}
              className={`rounded-xl p-2 transition ${
                showSearch || filter
                  ? 'bg-[#7aa2f7]/20 text-[#7aa2f7]'
                  : 'text-[#a9b1d6] hover:bg-[#24283b]'
              }`}
              aria-label="Buscar"
            >
              <Search className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setHideDone((h) => !h)}
              className={`rounded-xl p-2 transition ${
                hideDone ? 'bg-[#7aa2f7]/20 text-[#7aa2f7]' : 'text-[#a9b1d6] hover:bg-[#24283b]'
              }`}
              aria-label={hideDone ? 'Mostrar completadas' : 'Ocultar completadas'}
            >
              {hideDone ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            </button>
            <button
              type="button"
              onClick={() => void flushQueue()}
              disabled={syncState === 'syncing'}
              className="rounded-xl p-2 text-[#a9b1d6] hover:bg-[#24283b] disabled:opacity-50"
              aria-label="Sincronizar"
            >
              <RefreshCw
                className={`h-5 w-5 ${syncState === 'syncing' ? 'animate-spin text-[#e0af68]' : ''}`}
              />
            </button>
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="rounded-xl p-2 text-[#a9b1d6] hover:bg-[#24283b]"
              aria-label="Ajustes"
            >
              <Settings className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Search input */}
        {showSearch && (
          <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-[#414868] bg-[#24283b] px-3 py-2">
            <Search className="h-4 w-4 text-[#565f89]" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filtrar tareas..."
              autoFocus
              className="w-full bg-transparent text-sm text-[#c0caf5] placeholder-[#565f89] focus:outline-none"
            />
            {filter && (
              <button
                type="button"
                onClick={() => setFilter('')}
                className="text-[#a9b1d6]"
                aria-label="Limpiar búsqueda"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        )}

        {/* Section filter pills */}
        {sections.length > 1 && (
          <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
            <button
              type="button"
              onClick={() => setActiveSection('__ALL__')}
              className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium transition ${
                activeSection === '__ALL__'
                  ? 'bg-[#7aa2f7] text-[#1a1b26]'
                  : 'bg-[#24283b] text-[#a9b1d6]'
              }`}
            >
              Todas
            </button>
            {sections.map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => setActiveSection(sec)}
                className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium transition ${
                  activeSection === sec
                    ? 'bg-[#7aa2f7] text-[#1a1b26]'
                    : 'bg-[#24283b] text-[#a9b1d6]'
                }`}
              >
                {sec}
              </button>
            ))}
          </div>
        )}

        {/* Sync status pill */}
        {(syncState === 'error' || !isOnline || syncState === 'offline') && (
          <div
            className={`mt-2 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs ${
              syncState === 'error'
                ? 'bg-[#f7768e]/15 text-[#f7768e]'
                : 'bg-[#e0af68]/15 text-[#e0af68]'
            }`}
          >
            {syncState === 'error' ? (
              <Cloud className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <CloudOff className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="truncate">
              {syncState === 'error'
                ? syncError
                : 'Sin conexión — tus cambios se sincronizarán al volver online'}
            </span>
          </div>
        )}
      </header>

      {/* Main Task List */}
      <main className="flex-1 px-3 py-3 pb-28">
        {groupedTasks.length === 0 ? (
          <div className="mt-14 text-center">
            <p className="text-sm text-[#565f89]">
              {syncState === 'syncing'
                ? 'Cargando tareas desde GitHub...'
                : 'No hay tareas para mostrar.'}
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {groupedTasks.map((group) => (
              <section key={group.section || '__root__'}>
                {group.section && (
                  <h2 className="mb-2 px-1 text-xs font-bold tracking-wider text-[#e0af68] uppercase">
                    {group.section}
                  </h2>
                )}
                <ul className="space-y-1.5">
                  {group.items.map((task) => {
                    const indentLevel = Math.min(
                      3,
                      Math.floor(task.indent.replace(/\t/g, '  ').length / 2)
                    );
                    const isEditing = editingLine === task.lineIndex;

                    return (
                      <li
                        key={`${task.lineIndex}-${task.text}`}
                        style={{ marginLeft: `${indentLevel * 18}px` }}
                        className="flex items-start gap-2.5 rounded-2xl border border-[#292e42] bg-[#24283b]/80 px-3 py-3 transition active:bg-[#292e42]"
                      >
                        {/* Touch-friendly Checkbox */}
                        <button
                          type="button"
                          onClick={() => handleToggle(task)}
                          aria-label={task.done ? 'Desmarcar tarea' : 'Completar tarea'}
                          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border-2 transition ${
                            task.done
                              ? 'border-[#9ece6a] bg-[#9ece6a] text-[#1a1b26]'
                              : 'border-[#7aa2f7] bg-transparent'
                          }`}
                        >
                          {task.done && <Check className="h-4 w-4 stroke-[3]" />}
                        </button>

                        {/* Task Text or Inline Editor */}
                        {isEditing ? (
                          <div className="flex flex-1 flex-col gap-2">
                            <input
                              type="text"
                              value={editingText}
                              onChange={(e) => setEditingText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitEdit(task);
                                if (e.key === 'Escape') setEditingLine(null);
                              }}
                              autoFocus
                              className="w-full rounded-lg border border-[#7aa2f7] bg-[#1a1b26] px-2.5 py-1.5 text-sm text-[#c0caf5] focus:outline-none"
                            />
                            <div className="flex items-center justify-between">
                              <button
                                type="button"
                                onClick={() => handleDelete(task)}
                                className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[#f7768e] hover:bg-[#f7768e]/15"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Eliminar
                              </button>
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingLine(null)}
                                  className="rounded-lg px-2.5 py-1 text-xs text-[#a9b1d6] hover:bg-[#414868]/40"
                                >
                                  Cancelar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => commitEdit(task)}
                                  className="rounded-lg bg-[#7aa2f7] px-3 py-1 text-xs font-semibold text-[#1a1b26]"
                                >
                                  Guardar
                                </button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => handleToggle(task)}
                              className={`flex-1 text-left text-[15px] leading-snug break-words ${
                                task.done ? 'text-[#565f89] line-through' : 'text-[#c0caf5]'
                              }`}
                            >
                              {task.text}
                            </button>
                            <button
                              type="button"
                              onClick={() => startEdit(task)}
                              className="rounded-lg p-1.5 text-[#565f89] hover:bg-[#414868]/40 hover:text-[#a9b1d6]"
                              aria-label="Editar tarea"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </main>

      {/* Fixed Bottom Quick-Add Bar */}
      <form
        onSubmit={handleAdd}
        className="safe-bottom fixed inset-x-0 bottom-0 z-20 mx-auto max-w-xl border-t border-[#292e42] bg-[#1a1b26]/95 px-3 pt-2.5 backdrop-blur-md"
      >
        {sections.length > 0 && activeSection === '__ALL__' && (
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] text-[#a9b1d6]">
            <span>Añadir en:</span>
            <select
              value={newTaskSection}
              onChange={(e) => setNewTaskSection(e.target.value)}
              className="rounded-md bg-[#24283b] px-2 py-0.5 text-xs font-medium text-[#e0af68] focus:outline-none"
            >
              {sections.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={newTaskText}
            onChange={(e) => setNewTaskText(e.target.value)}
            placeholder="Añadir tarea rápida..."
            className="flex-1 rounded-2xl border border-[#414868] bg-[#24283b] px-4 py-3 text-sm text-[#c0caf5] placeholder-[#565f89] focus:border-[#7aa2f7] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newTaskText.trim()}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#7aa2f7] text-[#1a1b26] transition active:scale-95 disabled:opacity-40"
            aria-label="Añadir tarea"
          >
            <Plus className="h-5 w-5 stroke-[2.5]" />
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
