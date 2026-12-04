import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CornerDownLeft,
  Eye,
  EyeOff,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { SettingsModal } from './components/SettingsModal';
import { SwipeableRow } from './components/SwipeableRow';
import { TareasView } from './components/TareasView';
import { CalendarView } from './components/CalendarView';
import {
  defaultRecurrenceDraft,
  draftToCompactRule,
  RecurrencePicker,
  type RecurrenceDraft,
} from './components/RecurrencePicker';
import {
  createBaseTaskContent,
  formatCountdown,
  isUpcomingWithin7Days,
  parseBaseTask,
  sortBaseTasks,
  updateBaseTaskFrontmatter,
  updateBaseTaskNotes,
  type BaseTask,
  type BaseTaskFrontmatterPatch,
} from './lib/baseTasks';
import {
  fetchFile,
  GitHubConflictError,
  listDirectory,
  prependLogEntry,
  syncFileOps,
  upsertFile,
  type GitHubConfig,
} from './lib/github';
import { MarkdownDocument, taskToRef, type TaskItem, type TaskOp } from './lib/markdown';
import {
  buildCompactRecurringTask,
  deriveSiblingPath,
  extractDueDate,
  extractRecurrenceRule,
  getLastResetDate,
  isTaskDueOrOverdue,
  rescheduleTaskText,
  resetRoutinesContent,
  revertTaskDueToToday,
  setLastResetDate,
  todayIso,
} from './lib/recurrence';
import {
  emptyCache,
  isConfigValid,
  loadBaseTasksCache,
  loadConfig,
  loadMultiCache,
  loadMultiQueue,
  saveBaseTasksCache,
  saveConfig,
  saveMultiCache,
  saveMultiQueue,
  type BaseTasksCache,
  type DocKey,
  type MultiCache,
  type MultiQueue,
} from './lib/storage';
import { parseTaskDisplay } from './lib/taskDisplay';

type SyncState = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
type ActiveTab =
  | 'hoy'
  | 'proximamente'
  | 'tareas'
  | 'calendario'
  | 'rutinas'
  | 'recurrentes'
  | 'todo'
  | 'log';
type EditableDocKey = 'todo' | 'routines' | 'recurring';

const BASE_TASKS_DIR = 'Archivos/Tareas';

function isProximamenteSection(section: string): boolean {
  return (
    section
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase() === 'proximamente'
  );
}

interface PendingRecurringCompletion {
  task: TaskItem;
  taskKey: string;
  titleClean: string;
  nextText: string;
  nextDue: string;
  today: string;
}

const DEFAULT_ROUTINES_TEMPLATE = `---\nlast_reset: ${todayIso()}\n---\n\n## Rutina Diaria\n`;
const DEFAULT_RECURRING_TEMPLATE = `## Semanales\n\n## Mensuales\n`;

interface DisplayGroup {
  id: string;
  docKey: EditableDocKey;
  title: string;
  badgeColor: string;
  items: TaskItem[];
}

export function App() {
  const [cfg, setCfg] = useState<GitHubConfig>(() => loadConfig());
  const [showSettings, setShowSettings] = useState<boolean>(() => !isConfigValid(loadConfig()));

  const [cache, setCache] = useState<MultiCache>(() => loadMultiCache());
  const [queues, setQueues] = useState<MultiQueue>(() => loadMultiQueue());
  const [baseTasksCache, setBaseTasksCache] = useState<BaseTasksCache>(() => loadBaseTasksCache());
  const [expandedBaseTaskPath, setExpandedBaseTaskPath] = useState<string | null>(null);

  const [syncState, setSyncState] = useState<SyncState>('idle');
  const [syncError, setSyncError] = useState<string>('');
  const [toast, setToast] = useState<string>('');
  const [pendingRecurringUndo, setPendingRecurringUndo] =
    useState<PendingRecurringCompletion | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() => navigator.onLine);

  const [activeTab, setActiveTab] = useState<ActiveTab>('hoy');
  const [hideDone, setHideDone] = useState<boolean>(false);
  const [filter, setFilter] = useState<string>('');
  const [showSearch, setShowSearch] = useState<boolean>(false);

  const [newTaskText, setNewTaskText] = useState<string>('');
  const [newTargetDoc, setNewTargetDoc] = useState<EditableDocKey>('todo');
  const [newTargetSection, setNewTargetSection] = useState<string>('');
  const [recurDraft, setRecurDraft] = useState<RecurrenceDraft>(() => defaultRecurrenceDraft());

  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingText, setEditingText] = useState<string>('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [pullDistance, setPullDistance] = useState<number>(0);
  const pullStartYRef = useRef<number | null>(null);
  const pullStartXRef = useRef<number>(0);
  const pullVibratedRef = useRef<boolean>(false);
  const [subtaskParent, setSubtaskParent] = useState<{
    docKey: EditableDocKey;
    parent: TaskItem;
  } | null>(null);
  const addInputRef = useRef<HTMLInputElement | null>(null);

  const syncInFlightRef = useRef<boolean>(false);
  const bgPollingRef = useRef<boolean>(false);
  const etagsRef = useRef<Record<DocKey, string | undefined>>({
    todo: undefined,
    routines: undefined,
    recurring: undefined,
    log: undefined,
  });
  const debounceTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const pendingRecurringRef = useRef<PendingRecurringCompletion | null>(null);
  const pendingRecurringTimerRef = useRef<number | null>(null);

  const cacheRef = useRef<MultiCache>(cache);
  const queuesRef = useRef<MultiQueue>(queues);
  const baseTasksCacheRef = useRef<BaseTasksCache>(baseTasksCache);
  const baseTasksDirEtagRef = useRef<string | undefined>(undefined);
  cacheRef.current = cache;
  queuesRef.current = queues;
  baseTasksCacheRef.current = baseTasksCache;

  const paths = useMemo(
    () => ({
      todo: cfg.path || '_ToDo.md',
      routines: deriveSiblingPath(cfg.path || '_ToDo.md', '_Rutinas.md'),
      recurring: deriveSiblingPath(cfg.path || '_ToDo.md', '_Recurrentes.md'),
      log: deriveSiblingPath(cfg.path || '_ToDo.md', '_Log.md'),
    }),
    [cfg.path]
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(''), 3200);
  }, []);

  // Derived optimistic documents
  const todoDoc = useMemo(() => {
    const d = MarkdownDocument.parse(cache.todo.content);
    if (queues.todo.length > 0) d.applyOps(queues.todo);
    return d;
  }, [cache.todo.content, queues.todo]);

  const routinesDoc = useMemo(() => {
    const d = MarkdownDocument.parse(cache.routines.content);
    if (queues.routines.length > 0) d.applyOps(queues.routines);
    return d;
  }, [cache.routines.content, queues.routines]);

  const recurringDoc = useMemo(() => {
    const d = MarkdownDocument.parse(cache.recurring.content);
    if (queues.recurring.length > 0) d.applyOps(queues.recurring);
    return d;
  }, [cache.recurring.content, queues.recurring]);

  const updateCacheEntry = useCallback((key: DocKey, content: string, sha: string) => {
    setCache((prev) => {
      const next: MultiCache = {
        ...prev,
        [key]: { content, sha, updatedAt: Date.now() },
      };
      saveMultiCache(next);
      return next;
    });
  }, []);

  const updateBaseTaskCacheEntry = useCallback((path: string, content: string, sha: string) => {
    setBaseTasksCache((prev) => {
      const next: BaseTasksCache = {
        ...prev,
        [path]: { content, sha },
      };
      saveBaseTasksCache(next);
      return next;
    });
  }, []);

  const syncBaseTasks = useCallback(async (activeCfg: GitHubConfig, useEtag: boolean) => {
    const res = await listDirectory(
      activeCfg,
      BASE_TASKS_DIR,
      useEtag ? baseTasksDirEtagRef.current : undefined
    );
    if (res.status === 'not_modified') return;
    if (res.status === 'not_found') {
      baseTasksDirEtagRef.current = undefined;
      if (Object.keys(baseTasksCacheRef.current).length > 0) {
        setBaseTasksCache({});
        saveBaseTasksCache({});
      }
      return;
    }

    baseTasksDirEtagRef.current = res.etag;
    const mdEntries = res.entries.filter(
      (e) => e.type === 'file' && e.name.toLowerCase().endsWith('.md')
    );
    const current = baseTasksCacheRef.current;
    const livePaths = new Set(mdEntries.map((e) => e.path));
    const toFetch = mdEntries.filter((e) => !current[e.path] || current[e.path].sha !== e.sha);
    const hasRemovals = Object.keys(current).some((p) => !livePaths.has(p));

    if (toFetch.length === 0 && !hasRemovals) return;

    const fetched = await Promise.all(
      toFetch.map(async (entry) => {
        const fileRes = await fetchFile(activeCfg, entry.path);
        return { path: entry.path, fileRes };
      })
    );

    const next: BaseTasksCache = {};
    for (const entry of mdEntries) {
      const existing = current[entry.path];
      if (existing && existing.sha === entry.sha) {
        next[entry.path] = existing;
      }
    }
    for (const { path, fileRes } of fetched) {
      if (fileRes.status === 'ok') {
        next[path] = { content: fileRes.file.content, sha: fileRes.file.sha };
      }
    }
    setBaseTasksCache(next);
    saveBaseTasksCache(next);
  }, []);

  // Auto-reset `_Rutinas.md` once per new calendar day and log previous day's summary
  const checkDailyRoutineReset = useCallback(
    async (activeCfg: GitHubConfig, content: string, sha: string) => {
      if (!content.trim() || !sha) return;
      const today = todayIso();
      const lastReset = getLastResetDate(content);

      if (!lastReset) {
        // First time: stamp today's date in frontmatter without wiping checkboxes
        const stamped = setLastResetDate(content, today);
        try {
          const newSha = await upsertFile(
            activeCfg,
            paths.routines,
            stamped,
            sha,
            'todo(_Rutinas.md): init last_reset'
          );
          etagsRef.current.routines = undefined;
          updateCacheEntry('routines', stamped, newSha);
        } catch {
          // ignore concurrent stamp
        }
        return;
      }

      if (lastReset < today) {
        const { resetContent, completedNames, totalCount, prevDate } = resetRoutinesContent(
          content,
          today
        );
        try {
          const newSha = await upsertFile(
            activeCfg,
            paths.routines,
            resetContent,
            sha,
            `todo(_Rutinas.md): daily reset (${today})`
          );
          etagsRef.current.routines = undefined;
          updateCacheEntry('routines', resetContent, newSha);

          if (completedNames.length > 0) {
            const logDate = prevDate || lastReset;
            const entry = `- ${logDate} | rutinas: ${completedNames.length}/${totalCount} | ${completedNames.join(', ')}`;
            const logFile = await prependLogEntry(activeCfg, paths.log, entry);
            etagsRef.current.log = undefined;
            updateCacheEntry('log', logFile.content, logFile.sha);
          }
          showToast(`↻ Rutinas reseteadas para ${today}`);
        } catch {
          // If 409, another device already reset it today — next poll picks it up cleanly
        }
      }
    },
    [paths.log, paths.routines, showToast, updateCacheEntry]
  );

  const flushAll = useCallback(
    async (activeCfg: GitHubConfig = cfg) => {
      if (!isConfigValid(activeCfg) || syncInFlightRef.current) return;
      if (!navigator.onLine) {
        setSyncState('offline');
        return;
      }

      syncInFlightRef.current = true;
      setSyncState('syncing');
      setSyncError('');

      try {
        // 1. Flush any queued writes per editable file
        const editableKeys: EditableDocKey[] = ['todo', 'routines', 'recurring'];
        for (const key of editableKeys) {
          const ops = [...queuesRef.current[key]];
          if (ops.length > 0) {
            const template =
              key === 'routines'
                ? DEFAULT_ROUTINES_TEMPLATE
                : key === 'recurring'
                  ? DEFAULT_RECURRING_TEMPLATE
                  : '';
            const updated = await syncFileOps(
              activeCfg,
              paths[key],
              cacheRef.current[key].content,
              cacheRef.current[key].sha,
              ops,
              template
            );
            etagsRef.current[key] = undefined;
            updateCacheEntry(key, updated.content, updated.sha);
            setQueues((prev) => {
              const next: MultiQueue = {
                ...prev,
                [key]: prev[key].slice(ops.length),
              };
              saveMultiQueue(next);
              return next;
            });
          }
        }

        // 2. Fetch latest versions of all 4 files + Archivos/Tareas directory in parallel
        const allKeys: DocKey[] = ['todo', 'routines', 'recurring', 'log'];
        const [results] = await Promise.all([
          Promise.all(
            allKeys.map(async (key) => ({
              key,
              res: await fetchFile(activeCfg, paths[key]),
            }))
          ),
          syncBaseTasks(activeCfg, false),
        ]);

        let routinesToCheck: { content: string; sha: string } | null = null;
        for (const { key, res } of results) {
          if (res.status === 'ok') {
            etagsRef.current[key] = res.file.etag;
            updateCacheEntry(key, res.file.content, res.file.sha);
            if (key === 'routines') {
              routinesToCheck = { content: res.file.content, sha: res.file.sha };
            }
          } else if (res.status === 'not_found') {
            etagsRef.current[key] = undefined;
            updateCacheEntry(key, '', '');
          }
        }

        if (routinesToCheck) {
          await checkDailyRoutineReset(activeCfg, routinesToCheck.content, routinesToCheck.sha);
        }

        setSyncState('synced');
      } catch (err) {
        setSyncState(navigator.onLine ? 'error' : 'offline');
        setSyncError(err instanceof Error ? err.message : 'sync failed');
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [cfg, checkDailyRoutineReset, paths, syncBaseTasks, updateCacheEntry]
  );

  useEffect(() => {
    if (isConfigValid(cfg)) {
      void flushAll(cfg);
    }
  }, [cfg, flushAll]);

  // 5-second silent background ETag polling across all files
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      void flushAll();
    };
    const onOffline = () => {
      setIsOnline(false);
      setSyncState('offline');
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && isConfigValid(cfg)) {
        void flushAll();
      }
    };

    const intervalId = window.setInterval(async () => {
      const totalQueued =
        queuesRef.current.todo.length +
        queuesRef.current.routines.length +
        queuesRef.current.recurring.length;

      if (
        document.visibilityState !== 'visible' ||
        !navigator.onLine ||
        !isConfigValid(cfg) ||
        syncInFlightRef.current ||
        bgPollingRef.current ||
        totalQueued > 0
      ) {
        return;
      }

      bgPollingRef.current = true;
      try {
        const pollKeys: DocKey[] = ['todo', 'routines', 'recurring', 'log'];
        await Promise.all([
          ...pollKeys.map(async (key) => {
            const res = await fetchFile(cfg, paths[key], etagsRef.current[key]);
            if (res.status === 'ok') {
              etagsRef.current[key] = res.file.etag;
              if (res.file.sha !== cacheRef.current[key].sha) {
                updateCacheEntry(key, res.file.content, res.file.sha);
                if (key === 'routines') {
                  void checkDailyRoutineReset(cfg, res.file.content, res.file.sha);
                }
              }
            }
          }),
          syncBaseTasks(cfg, true),
        ]);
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
  }, [cfg, checkDailyRoutineReset, flushAll, paths, syncBaseTasks, updateCacheEntry]);

  const enqueueOp = useCallback(
    (docKey: EditableDocKey, op: TaskOp) => {
      setQueues((prev) => {
        const next: MultiQueue = {
          ...prev,
          [docKey]: [...prev[docKey], op],
        };
        saveMultiQueue(next);
        return next;
      });

      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        void flushAll();
      }, 850);
    },
    [flushAll]
  );

  const commitPendingRecurring = useCallback(
    (pending: PendingRecurringCompletion) => {
      if (pendingRecurringTimerRef.current) {
        window.clearTimeout(pendingRecurringTimerRef.current);
        pendingRecurringTimerRef.current = null;
      }
      pendingRecurringRef.current = null;
      setPendingRecurringUndo(null);

      enqueueOp('recurring', {
        kind: 'edit',
        target: taskToRef(pending.task),
        newText: pending.nextText,
      });

      if (navigator.onLine && isConfigValid(cfg)) {
        const entry = `- ${pending.today} | recurrente: ${pending.titleClean} (próxima: ${pending.nextDue})`;
        void prependLogEntry(cfg, paths.log, entry)
          .then((logFile) => {
            etagsRef.current.log = undefined;
            updateCacheEntry('log', logFile.content, logFile.sha);
          })
          .catch(() => {
            // non-blocking log write
          });
      }
    },
    [cfg, enqueueOp, paths.log, updateCacheEntry]
  );

  const cancelPendingRecurring = useCallback(() => {
    if (pendingRecurringTimerRef.current) {
      window.clearTimeout(pendingRecurringTimerRef.current);
      pendingRecurringTimerRef.current = null;
    }
    pendingRecurringRef.current = null;
    setPendingRecurringUndo(null);
  }, []);

  useEffect(() => {
    return () => {
      if (pendingRecurringTimerRef.current) {
        window.clearTimeout(pendingRecurringTimerRef.current);
      }
    };
  }, []);

  // Toggling a task:
  // - In `_Recurrentes.md`:
  //   - Due/overdue: stages a 3-second undoable reschedule + `_Log.md` write
  //   - Already in schedule (`dueDate > today`): reverts due date back to today
  // - In `_ToDo.md` / `_Rutinas.md`: normal toggle
  const handleToggle = (docKey: EditableDocKey, task: TaskItem) => {
    if (docKey === 'recurring' && !task.done) {
      const today = todayIso();
      const taskKey = `${task.section}:${task.text}:${task.occurrence}`;

      if (pendingRecurringRef.current?.taskKey === taskKey) {
        return;
      }

      if (pendingRecurringRef.current) {
        commitPendingRecurring(pendingRecurringRef.current);
      }

      const titleClean = parseTaskDisplay(task.text, false)
        .segments.map((s) => s.text)
        .join('')
        .trim();

      if (isTaskDueOrOverdue(task.text, today)) {
        const { nextText, nextDue } = rescheduleTaskText(task.text, today);
        const pending: PendingRecurringCompletion = {
          task,
          taskKey,
          titleClean,
          nextText,
          nextDue,
          today,
        };
        pendingRecurringRef.current = pending;
        setPendingRecurringUndo(pending);
        pendingRecurringTimerRef.current = window.setTimeout(() => {
          if (pendingRecurringRef.current?.taskKey === taskKey) {
            commitPendingRecurring(pending);
          }
        }, 3000);
      } else {
        const revertedText = revertTaskDueToToday(task.text, today);
        enqueueOp('recurring', {
          kind: 'edit',
          target: taskToRef(task),
          newText: revertedText,
        });
        showToast(`↺ ${titleClean} → devuelta a Hoy`);
      }
      return;
    }

    enqueueOp(docKey, {
      kind: 'toggle',
      target: taskToRef(task),
      done: !task.done,
    });
  };

  const proximamenteSectionName = useMemo(
    () => todoDoc.sections().find((s) => isProximamenteSection(s)) || 'Próximamente',
    [todoDoc]
  );

  const hoySectionName = useMemo(
    () => todoDoc.sections().find((s) => !isProximamenteSection(s)) || 'Hoy',
    [todoDoc]
  );

  // Sync quick-add target doc & section with active tab
  useEffect(() => {
    if (activeTab === 'rutinas') {
      setNewTargetDoc('routines');
    } else if (activeTab === 'recurrentes') {
      setNewTargetDoc('recurring');
    } else if (activeTab === 'proximamente') {
      setNewTargetDoc('todo');
      setNewTargetSection(proximamenteSectionName);
    } else if (activeTab === 'todo' || activeTab === 'hoy') {
      setNewTargetDoc('todo');
    }
  }, [activeTab, proximamenteSectionName]);

  const targetSections = useMemo(() => {
    if (newTargetDoc === 'routines') return routinesDoc.sections();
    if (newTargetDoc === 'recurring') return recurringDoc.sections();
    const secs = todoDoc.sections();
    if (activeTab === 'proximamente' && !secs.some((s) => isProximamenteSection(s))) {
      return [...secs, 'Próximamente'];
    }
    return secs;
  }, [activeTab, newTargetDoc, routinesDoc, recurringDoc, todoDoc]);

  useEffect(() => {
    if (targetSections.length > 0 && !targetSections.includes(newTargetSection)) {
      if (activeTab === 'proximamente' && newTargetDoc === 'todo') {
        setNewTargetSection(proximamenteSectionName);
      } else {
        setNewTargetSection(targetSections[0]);
      }
    } else if (targetSections.length === 0) {
      setNewTargetSection('');
    }
  }, [activeTab, newTargetDoc, proximamenteSectionName, targetSections, newTargetSection]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = newTaskText.trim();
    if (!raw) return;

    if (subtaskParent) {
      enqueueOp(subtaskParent.docKey, {
        kind: 'add',
        target: { section: subtaskParent.parent.section, text: '', occurrence: 0 },
        after: taskToRef(subtaskParent.parent),
        newText: raw,
        done: false,
      });
      // Ensure parent is expanded so the new subtask is immediately visible
      const ck = `${subtaskParent.docKey}:${subtaskParent.parent.section}:${subtaskParent.parent.text}:${subtaskParent.parent.occurrence}`;
      setCollapsed((prev) => (prev[ck] ? { ...prev, [ck]: false } : prev));
      setNewTaskText('');
      return;
    }

    let finalText = raw;
    if (newTargetDoc === 'recurring' && !extractRecurrenceRule(raw)) {
      const rule = draftToCompactRule(recurDraft);
      finalText = buildCompactRecurringTask(raw, rule, todayIso());
    }

    const section = newTargetSection || targetSections[0] || '';
    enqueueOp(newTargetDoc, {
      kind: 'add',
      target: { section, text: '', occurrence: 0 },
      newText: finalText,
      done: false,
    });
    setNewTaskText('');
  };

  const handleIndent = (docKey: EditableDocKey, task: TaskItem) => {
    setEditingKey(null);
    enqueueOp(docKey, { kind: 'indent', target: taskToRef(task) });
  };

  const handleOutdent = (docKey: EditableDocKey, task: TaskItem) => {
    setEditingKey(null);
    enqueueOp(docKey, { kind: 'outdent', target: taskToRef(task) });
  };

  const handleMoveOrder = (
    docKey: EditableDocKey,
    task: TaskItem,
    direction: 'up' | 'down'
  ) => {
    setEditingKey(null);
    enqueueOp(docKey, { kind: 'move_order', target: taskToRef(task), direction });
  };

  const handleMoveSection = (task: TaskItem, targetSection: string) => {
    setEditingKey(null);
    enqueueOp('todo', {
      kind: 'move_section',
      target: taskToRef(task),
      newSection: targetSection,
    });
    showToast(
      isProximamenteSection(targetSection) ? '→ movida a Próximamente' : '→ movida a Hoy'
    );
  };

  const toggleCollapse = (collapseKey: string) => {
    setCollapsed((prev) => ({ ...prev, [collapseKey]: !prev[collapseKey] }));
  };

  const handleManualResetRoutines = async () => {
    if (!cache.routines.content.trim()) return;
    const today = todayIso();
    const { resetContent, completedNames, totalCount } = resetRoutinesContent(
      cache.routines.content,
      today
    );
    try {
      setSyncState('syncing');
      const newSha = await upsertFile(
        cfg,
        paths.routines,
        resetContent,
        cache.routines.sha,
        `todo(_Rutinas.md): manual reset (${today})`
      );
      etagsRef.current.routines = undefined;
      updateCacheEntry('routines', resetContent, newSha);
      if (completedNames.length > 0) {
        const entry = `- ${today} | rutinas: ${completedNames.length}/${totalCount} | ${completedNames.join(', ')}`;
        const logFile = await prependLogEntry(cfg, paths.log, entry);
        etagsRef.current.log = undefined;
        updateCacheEntry('log', logFile.content, logFile.sha);
      }
      setSyncState('synced');
      showToast('↻ Rutinas reseteadas y guardadas en _Log.md');
    } catch (err) {
      setSyncState('error');
      setSyncError(err instanceof Error ? err.message : 'Error al resetear');
    }
  };

  const startEdit = (docKey: EditableDocKey, task: TaskItem) => {
    setEditingKey(`${docKey}:${task.lineIndex}`);
    setEditingText(task.text);
  };

  const commitEdit = (docKey: EditableDocKey, task: TaskItem) => {
    const trimmed = editingText.trim();
    setEditingKey(null);
    if (!trimmed || trimmed === task.text) return;
    enqueueOp(docKey, {
      kind: 'edit',
      target: taskToRef(task),
      newText: trimmed,
    });
  };

  const handleDelete = (docKey: EditableDocKey, task: TaskItem) => {
    setEditingKey(null);
    enqueueOp(docKey, {
      kind: 'delete',
      target: taskToRef(task),
    });
  };

  const filterTasks = useCallback(
    (items: TaskItem[]) => {
      const q = filter.trim().toLowerCase();
      return items.filter((t) => {
        if (hideDone && t.done) return false;
        if (q && !t.text.toLowerCase().includes(q) && !t.section.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      });
    },
    [filter, hideDone]
  );

  const today = todayIso();

  const baseTasks = useMemo<BaseTask[]>(() => {
    const parsed = Object.entries(baseTasksCache).map(([path, entry]) =>
      parseBaseTask(path, entry.sha, entry.content)
    );
    return sortBaseTasks(parsed);
  }, [baseTasksCache]);

  const upcomingBaseTasks = useMemo<BaseTask[]>(() => {
    const q = filter.trim().toLowerCase();
    return baseTasks.filter((t) => {
      if (!isUpcomingWithin7Days(t, today)) return false;
      if (q) {
        const hay = `${t.name} ${t.categoriaLabel} ${t.subcategoria}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [baseTasks, filter, today]);

  const mutateBaseTaskFrontmatter = useCallback(
    async (
      task: BaseTask,
      patch: BaseTaskFrontmatterPatch,
      commitMsg: string,
      toastMsg?: string
    ) => {
      const optimistic = updateBaseTaskFrontmatter(task.rawContent, patch);
      updateBaseTaskCacheEntry(task.path, optimistic, task.sha);

      if (!navigator.onLine || !isConfigValid(cfg)) {
        setSyncState('offline');
        return;
      }

      setSyncState('syncing');
      setSyncError('');
      try {
        let curContent = task.rawContent;
        let curSha = task.sha;
        const maxAttempts = 4;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          if (attempt > 0 || !curSha) {
            const res = await fetchFile(cfg, task.path);
            if (res.status === 'ok') {
              curContent = res.file.content;
              curSha = res.file.sha;
            }
          }
          const nextContent = updateBaseTaskFrontmatter(curContent, patch);
          try {
            const newSha = await upsertFile(cfg, task.path, nextContent, curSha, commitMsg);
            baseTasksDirEtagRef.current = undefined;
            updateBaseTaskCacheEntry(task.path, nextContent, newSha);
            setSyncState('synced');
            if (toastMsg) showToast(toastMsg);
            return;
          } catch (err) {
            if (err instanceof GitHubConflictError) continue;
            throw err;
          }
        }
        throw new Error(`No se pudo actualizar ${task.name} tras varios reintentos.`);
      } catch (err) {
        setSyncState(navigator.onLine ? 'error' : 'offline');
        setSyncError(err instanceof Error ? err.message : 'Error al actualizar tarea');
      }
    },
    [cfg, showToast, updateBaseTaskCacheEntry]
  );

  const handleToggleBaseTaskEstado = useCallback(
    (task: BaseTask) => {
      const nextEstado = !task.estado;
      void mutateBaseTaskFrontmatter(
        task,
        { estado: nextEstado },
        `todo(${task.name}.md): ${nextEstado ? 'complete' : 'reopen'}`,
        nextEstado ? `✓ ${task.name} completada` : `○ ${task.name} reabierta`
      );
    },
    [mutateBaseTaskFrontmatter]
  );

  const handleUpdateBaseTaskProps = useCallback(
    (task: BaseTask, patch: BaseTaskFrontmatterPatch) => {
      void mutateBaseTaskFrontmatter(
        task,
        patch,
        `todo(${task.name}.md): update properties`,
        `✓ ${task.name} actualizada`
      );
    },
    [mutateBaseTaskFrontmatter]
  );

  const mutateBaseTaskSubtasks = useCallback(
    async (task: BaseTask, ops: TaskOp[]) => {
      const doc = MarkdownDocument.parse(task.rawContent);
      doc.applyOps(ops);
      const optimistic = doc.serialize();
      updateBaseTaskCacheEntry(task.path, optimistic, task.sha);

      if (!navigator.onLine || !isConfigValid(cfg)) {
        setSyncState('offline');
        return;
      }

      setSyncState('syncing');
      setSyncError('');
      try {
        const updated = await syncFileOps(cfg, task.path, task.rawContent, task.sha, ops);
        baseTasksDirEtagRef.current = undefined;
        updateBaseTaskCacheEntry(task.path, updated.content, updated.sha);
        setSyncState('synced');
      } catch (err) {
        setSyncState(navigator.onLine ? 'error' : 'offline');
        setSyncError(err instanceof Error ? err.message : 'Error al actualizar subtarea');
      }
    },
    [cfg, updateBaseTaskCacheEntry]
  );

  const handleToggleBaseSubtask = useCallback(
    (task: BaseTask, subtask: TaskItem) => {
      void mutateBaseTaskSubtasks(task, [
        { kind: 'toggle', target: taskToRef(subtask), done: !subtask.done },
      ]);
    },
    [mutateBaseTaskSubtasks]
  );

  const handleAddBaseSubtask = useCallback(
    (task: BaseTask, text: string) => {
      void mutateBaseTaskSubtasks(task, [
        {
          kind: 'add',
          target: { section: 'Subtareas', text: '', occurrence: 0 },
          newText: text,
          done: false,
        },
      ]);
    },
    [mutateBaseTaskSubtasks]
  );

  const handleCreateBaseTask = useCallback(
    async (opts: { name: string; fecha?: string; categoria?: string; subcategoria?: string }) => {
      const path = `${BASE_TASKS_DIR}/${opts.name}.md`;
      const content = createBaseTaskContent(opts);
      if (!navigator.onLine || !isConfigValid(cfg)) {
        setSyncState('offline');
        setSyncError('Necesitas conexión para crear una nota nueva');
        return;
      }
      setSyncState('syncing');
      setSyncError('');
      try {
        const newSha = await upsertFile(
          cfg,
          path,
          content,
          '',
          `todo(Tareas): create ${opts.name}.md`
        );
        baseTasksDirEtagRef.current = undefined;
        updateBaseTaskCacheEntry(path, content, newSha);
        setExpandedBaseTaskPath(path);
        setSyncState('synced');
        showToast(`✓ ${opts.name} creada`);
      } catch (err) {
        setSyncState(navigator.onLine ? 'error' : 'offline');
        setSyncError(err instanceof Error ? err.message : 'Error al crear tarea');
      }
    },
    [cfg, showToast, updateBaseTaskCacheEntry]
  );

  // Build visible groups depending on active tab
  const displayGroups = useMemo<DisplayGroup[]>(() => {
    const groups: DisplayGroup[] = [];

    const pushDocSections = (
      docKey: EditableDocKey,
      items: TaskItem[],
      badgeColor: string,
      fallbackTitle: string
    ) => {
      const filtered = filterTasks(items);
      const map = new Map<string, TaskItem[]>();
      for (const item of filtered) {
        const sec = item.section || fallbackTitle;
        const arr = map.get(sec) || [];
        arr.push(item);
        map.set(sec, arr);
      }
      for (const [title, secItems] of map.entries()) {
        groups.push({
          id: `${docKey}:${title}`,
          docKey,
          title,
          badgeColor,
          items: secItems,
        });
      }
    };

    if (activeTab === 'hoy') {
      // 1. Due or overdue recurring tasks (hide any task currently staged for 3s undo)
      const dueRecurring = recurringDoc.tasks().filter((t) => {
        if (!isTaskDueOrOverdue(t.text, today)) return false;
        if (
          pendingRecurringUndo &&
          `${t.section}:${t.text}:${t.occurrence}` === pendingRecurringUndo.taskKey
        ) {
          return false;
        }
        return true;
      });
      const filteredDue = filterTasks(dueRecurring);
      if (filteredDue.length > 0) {
        groups.push({
          id: 'recurring:due',
          docKey: 'recurring',
          title: 'toca hoy (recurrentes)',
          badgeColor: 'text-[#bb9af7]',
          items: filteredDue,
        });
      }

      // 2. Daily routines
      pushDocSections('routines', routinesDoc.tasks(), 'text-[#7dcfff]', 'rutina diaria');

      // 3. ToDo tasks (excluding Próximamente)
      pushDocSections(
        'todo',
        todoDoc.tasks().filter((t) => !isProximamenteSection(t.section)),
        'text-[#e0af68]',
        'todo'
      );
    } else if (activeTab === 'proximamente') {
      pushDocSections(
        'todo',
        todoDoc.tasks().filter((t) => isProximamenteSection(t.section)),
        'text-[#e0af68]',
        'Próximamente'
      );
    } else if (activeTab === 'rutinas') {
      pushDocSections('routines', routinesDoc.tasks(), 'text-[#7dcfff]', 'rutina diaria');
    } else if (activeTab === 'recurrentes') {
      const sorted = [...recurringDoc.tasks()].sort((a, b) => {
        const da = extractDueDate(a.text) || '9999-99-99';
        const db = extractDueDate(b.text) || '9999-99-99';
        return da.localeCompare(db);
      });
      pushDocSections('recurring', sorted, 'text-[#bb9af7]', 'recurrentes');
    } else if (activeTab === 'todo') {
      pushDocSections('todo', todoDoc.tasks(), 'text-[#e0af68]', 'todo');
    }

    return groups;
  }, [activeTab, filterTasks, pendingRecurringUndo, recurringDoc, routinesDoc, today, todoDoc]);

  // Metrics for header progress bar
  const { openCount, doneCount, progressPct } = useMemo(() => {
    if (activeTab === 'tareas') {
      const done = baseTasks.filter((t) => t.estado).length;
      const total = baseTasks.length;
      return {
        openCount: total - done,
        doneCount: done,
        progressPct: total > 0 ? Math.round((done / total) * 100) : 0,
      };
    }

    if (activeTab === 'calendario') {
      const datedBase = baseTasks.filter((t) => Boolean(t.fechaDate));
      const datedRecurring = recurringDoc.tasks().filter((t) => Boolean(extractDueDate(t.text)));
      const datedTodo = todoDoc.tasks().filter((t) => Boolean(extractDueDate(t.text)));
      const done =
        datedBase.filter((t) => t.estado).length + datedTodo.filter((t) => t.done).length;
      const total = datedBase.length + datedRecurring.length + datedTodo.length;
      return {
        openCount: total - done,
        doneCount: done,
        progressPct: total > 0 ? Math.round((done / total) * 100) : 0,
      };
    }

    if (activeTab === 'recurrentes') {
      const tasks = recurringDoc.tasks();
      const done = tasks.filter(
        (t) =>
          !isTaskDueOrOverdue(t.text, today) ||
          (pendingRecurringUndo !== null &&
            `${t.section}:${t.text}:${t.occurrence}` === pendingRecurringUndo.taskKey)
      ).length;
      const total = tasks.length;
      return {
        openCount: total - done,
        doneCount: done,
        progressPct: total > 0 ? Math.round((done / total) * 100) : 0,
      };
    }

    const relevant =
      activeTab === 'rutinas'
        ? routinesDoc.tasks()
        : activeTab === 'proximamente'
          ? todoDoc.tasks().filter((t) => isProximamenteSection(t.section))
          : activeTab === 'todo'
            ? todoDoc.tasks()
            : [
                ...routinesDoc.tasks(),
                ...recurringDoc.tasks().filter((t) => {
                  if (!isTaskDueOrOverdue(t.text, today)) return false;
                  if (
                    pendingRecurringUndo &&
                    `${t.section}:${t.text}:${t.occurrence}` === pendingRecurringUndo.taskKey
                  ) {
                    return false;
                  }
                  return true;
                }),
                ...todoDoc.tasks().filter((t) => !isProximamenteSection(t.section)),
              ];
    const done = relevant.filter((t) => t.done).length;
    const total = relevant.length;
    return {
      openCount: total - done,
      doneCount: done,
      progressPct: total > 0 ? Math.round((done / total) * 100) : 0,
    };
  }, [activeTab, baseTasks, pendingRecurringUndo, recurringDoc, routinesDoc, today, todoDoc]);

  const totalQueued = queues.todo.length + queues.routines.length + queues.recurring.length;

  const logLines = useMemo(() => {
    return cache.log.content
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith('- '));
  }, [cache.log.content]);

  const handleSaveConfig = (nextCfg: GitHubConfig) => {
    saveConfig(nextCfg);
    setCfg(nextCfg);
    setShowSettings(false);
    setCache(emptyCache());
    setBaseTasksCache({});
    saveBaseTasksCache({});
    etagsRef.current = { todo: undefined, routines: undefined, recurring: undefined, log: undefined };
    baseTasksDirEtagRef.current = undefined;
    void flushAll(nextCfg);
  };

  const syncDotColor =
    syncState === 'error'
      ? 'bg-[#f7768e]'
      : !isOnline || syncState === 'offline'
        ? 'bg-[#e0af68]'
        : syncState === 'syncing'
          ? 'bg-[#7aa2f7] animate-pulse'
          : 'bg-[#9ece6a]';

  const tabs: { id: ActiveTab; label: string }[] = [
    { id: 'hoy', label: 'hoy' },
    { id: 'proximamente', label: 'próximamente' },
    { id: 'tareas', label: 'tareas' },
    { id: 'calendario', label: 'cal' },
    { id: 'rutinas', label: 'rutinas' },
    { id: 'recurrentes', label: 'recurrentes' },
    { id: 'todo', label: 'todo' },
    { id: 'log', label: 'log' },
  ];

  const PULL_THRESHOLD = 64;

  const handlePullStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1 || window.scrollY > 2 || syncState === 'syncing') {
      pullStartYRef.current = null;
      return;
    }
    pullStartYRef.current = e.touches[0].clientY;
    pullStartXRef.current = e.touches[0].clientX;
    pullVibratedRef.current = false;
  };

  const handlePullMove = (e: React.TouchEvent) => {
    if (pullStartYRef.current === null || e.touches.length !== 1) return;
    const dy = e.touches[0].clientY - pullStartYRef.current;
    const dx = e.touches[0].clientX - pullStartXRef.current;
    if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
      if (pullDistance > 0) setPullDistance(0);
      return;
    }
    const damped = Math.round(92 * (1 - Math.exp(-dy / 140)));
    if (damped >= PULL_THRESHOLD && !pullVibratedRef.current) {
      pullVibratedRef.current = true;
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate(12);
      }
    }
    setPullDistance(damped);
  };

  const findLinkedBaseTask = useCallback(
    (rawText: string): BaseTask | undefined => {
      let clean = parseTaskDisplay(rawText, false)
        .segments.map((s) => s.text)
        .join('')
        .trim();
      if (clean.startsWith('[[') && clean.endsWith(']]')) {
        clean = clean.slice(2, -2).split('|')[0].trim();
      }
      if (!clean) return undefined;
      const lower = clean.toLowerCase();
      return baseTasks.find((bt) => bt.name.toLowerCase() === lower);
    },
    [baseTasks]
  );

  const handleDeleteBaseSubtask = useCallback(
    (task: BaseTask, subtask: TaskItem) => {
      void mutateBaseTaskSubtasks(task, [
        {
          kind: 'delete',
          target: taskToRef(subtask),
        },
      ]);
      showToast('✓ Subtarea eliminada');
    },
    [mutateBaseTaskSubtasks, showToast]
  );

  const handleUpdateBaseTaskNotes = useCallback(
    async (task: BaseTask, newNotes: string) => {
      const optimistic = updateBaseTaskNotes(task.rawContent, newNotes);
      updateBaseTaskCacheEntry(task.path, optimistic, task.sha);
      if (!isConfigValid(cfg) || !navigator.onLine) {
        setSyncState('offline');
        return;
      }
      try {
        setSyncState('syncing');
        let currentContent = task.rawContent;
        let currentSha = task.sha;
        for (let attempt = 0; attempt < 4; attempt++) {
          if (attempt > 0 || !currentSha) {
            const latest = await fetchFile(cfg, task.path);
            if (latest.status === 'ok') {
              currentContent = latest.file.content;
              currentSha = latest.file.sha;
            }
          }
          const nextContent = updateBaseTaskNotes(currentContent, newNotes);
          try {
            const newSha = await upsertFile(
              cfg,
              task.path,
              nextContent,
              currentSha,
              `todo(Tareas): edit notes in ${task.name}`
            );
            baseTasksDirEtagRef.current = undefined;
            updateBaseTaskCacheEntry(task.path, nextContent, newSha);
            setSyncState('synced');
            showToast(`✓ Notas guardadas en ${task.name}`);
            return;
          } catch (err) {
            if (err instanceof Error && err.name === 'GitHubConflictError') {
              continue;
            }
            throw err;
          }
        }
      } catch (err) {
        setSyncState('error');
        setSyncError(err instanceof Error ? err.message : 'Error al guardar notas');
      }
    },
    [cfg, showToast, updateBaseTaskCacheEntry]
  );

  const handleSendBaseTaskToHoy = useCallback(
    (bt: BaseTask) => {
      const want = bt.name.trim().toLowerCase();
      const exists = todoDoc.tasks().some(
        (t) =>
          t.section.toLowerCase() === hoySectionName.toLowerCase() &&
          parseTaskDisplay(t.text, false)
            .segments.map((s) => s.text)
            .join('')
            .trim()
            .toLowerCase() === want
      );
      if (exists) {
        showToast(`Ya está en ${hoySectionName}: ${bt.name}`);
        return;
      }
      enqueueOp('todo', {
        kind: 'add',
        target: { section: hoySectionName, text: '', occurrence: 0 },
        newText: bt.name,
        done: false,
      });
      showToast(`→ "${bt.name}" añadida a ${hoySectionName}`);
    },
    [enqueueOp, hoySectionName, showToast, todoDoc]
  );

  const handlePullEnd = () => {
    if (pullDistance >= PULL_THRESHOLD) {
      void flushAll();
    }
    pullStartYRef.current = null;
    setPullDistance(0);
  };

  return (
    <div
      onTouchStart={handlePullStart}
      onTouchMove={handlePullMove}
      onTouchEnd={handlePullEnd}
      onTouchCancel={handlePullEnd}
      className="mx-auto flex min-h-dvh max-w-xl flex-col bg-[#0f111a] font-mono text-[#c0caf5]"
    >
      {/* Omarchy / Waybar-style top statusline */}
      <header className="sticky top-0 z-20 border-b border-[#292e42] bg-[#0f111a]/95 backdrop-blur-sm">
        <div className="flex items-center justify-between gap-2 px-3.5 pt-3 pb-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className={`h-2 w-2 shrink-0 ${syncDotColor}`} />
            <span className="text-xs font-bold text-[#7aa2f7]">❯</span>
            <h1 className="truncate text-sm font-semibold tracking-tight text-[#c0caf5]">
              {activeTab === 'tareas'
                ? 'Archivos/Tareas/'
                : activeTab === 'calendario'
                  ? 'Calendario'
                  : activeTab === 'rutinas'
                    ? '_Rutinas.md'
                    : activeTab === 'recurrentes'
                      ? '_Recurrentes.md'
                      : activeTab === 'log'
                        ? '_Log.md'
                        : activeTab === 'proximamente'
                          ? 'Próximamente'
                          : cfg.path || '_ToDo.md'}
            </h1>
            {totalQueued > 0 && (
              <span className="border border-[#e0af68]/50 bg-[#e0af68]/10 px-1.5 py-0.5 text-[10px] text-[#e0af68]">
                +{totalQueued}
              </span>
            )}
          </div>

          <div className="flex items-center gap-0.5">
            {activeTab === 'rutinas' && cache.routines.content.trim() && (
              <button
                type="button"
                onClick={() => void handleManualResetRoutines()}
                className="p-1.5 text-[#565f89] hover:text-[#7dcfff]"
                title="Resetear rutinas ahora"
                aria-label="Resetear rutinas"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            )}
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
              onClick={() => void flushAll()}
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
        {activeTab !== 'log' && (
          <div className="px-3.5 pb-2">
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-[#565f89]">
              <span>
                <span className="text-[#c0caf5]">{openCount}</span> open ·{' '}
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
        )}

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

        {/* tmux-style buffer tabs */}
        <div className="flex overflow-x-auto border-t border-[#1f2335] px-2 [scrollbar-width:none]">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 border-b-2 px-3 py-2 text-[11px] font-medium tracking-wider uppercase transition ${
                activeTab === tab.id
                  ? 'border-[#7aa2f7] text-[#7aa2f7]'
                  : 'border-transparent text-[#565f89] hover:text-[#a9b1d6]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* 3-second recurring completion undo banner */}
        {pendingRecurringUndo && (
          <div className="flex items-center justify-between gap-2 border-t border-[#9ece6a]/50 bg-[#9ece6a]/15 px-3.5 py-2 text-[11px] text-[#9ece6a]">
            <span className="min-w-0 truncate">
              ✓{' '}
              <strong className="font-semibold text-[#c0caf5]">
                {pendingRecurringUndo.titleClean}
              </strong>{' '}
              → {pendingRecurringUndo.nextDue}
            </span>
            <button
              type="button"
              onClick={cancelPendingRecurring}
              className="shrink-0 border border-[#f7768e]/60 bg-[#f7768e]/15 px-2 py-0.5 text-[10px] font-bold tracking-wider text-[#f7768e] uppercase active:bg-[#f7768e] active:text-[#0f111a]"
            >
              [ CANCELAR ]
            </button>
          </div>
        )}

        {/* Toast / error / offline banner */}
        {toast && (
          <div className="border-t border-[#9ece6a]/30 bg-[#9ece6a]/10 px-3.5 py-1.5 text-[11px] text-[#9ece6a]">
            {toast}
          </div>
        )}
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

      {/* Pull-to-refresh terminal indicator */}
      <div
        style={{
          height: `${pullDistance}px`,
          opacity: pullDistance > 4 ? Math.min(1, pullDistance / 40) : 0,
          transition:
            pullStartYRef.current === null
              ? 'height 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease-out'
              : 'none',
        }}
        className="flex items-center justify-center overflow-hidden border-b border-[#1f2335] bg-[#131520] text-[11px]"
      >
        <span
          className={
            pullDistance >= PULL_THRESHOLD ? 'font-semibold text-[#7aa2f7]' : 'text-[#565f89]'
          }
        >
          {pullDistance >= PULL_THRESHOLD
            ? '↻ soltar para sincronizar'
            : '↓ tirar para sincronizar...'}
        </span>
      </div>

      {/* Main Content */}
      <main className="flex-1 px-3 py-3 pb-28">
        {activeTab === 'log' ? (
          <section className="border border-[#292e42] bg-[#131520]">
            <div className="flex items-center justify-between border-b border-[#292e42] bg-[#161826] px-3 py-1.5">
              <span className="text-[11px] font-semibold tracking-wider text-[#9ece6a] uppercase">
                # historial (_Log.md)
              </span>
              <span className="text-[10px] text-[#565f89]">{logLines.length} entradas</span>
            </div>
            {logLines.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#565f89]">
                — aún no hay registros en _Log.md —
              </div>
            ) : (
              <ul className="divide-y divide-[#1f2335]">
                {logLines.map((line, i) => {
                  const clean = line.slice(2);
                  const [datePart, ...rest] = clean.split(' | ');
                  return (
                    <li key={i} className="px-3 py-2 text-xs leading-relaxed">
                      <span className="mr-2 font-semibold text-[#7aa2f7]">{datePart}</span>
                      <span className="text-[#a9b1d6]">{rest.join(' · ')}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ) : activeTab === 'tareas' ? (
          <TareasView
            tasks={baseTasks}
            today={today}
            searchFilter={filter}
            expandedPath={expandedBaseTaskPath}
            onExpandedPathChange={setExpandedBaseTaskPath}
            onToggleEstado={handleToggleBaseTaskEstado}
            onToggleSubtask={handleToggleBaseSubtask}
            onAddSubtask={handleAddBaseSubtask}
            onDeleteSubtask={handleDeleteBaseSubtask}
            onUpdateProperties={handleUpdateBaseTaskProps}
            onUpdateNotes={handleUpdateBaseTaskNotes}
            onSendToHoy={handleSendBaseTaskToHoy}
            onCreateTask={handleCreateBaseTask}
            isSyncing={syncState === 'syncing'}
          />
        ) : activeTab === 'calendario' ? (
          <CalendarView
            baseTasks={baseTasks}
            recurringTasks={recurringDoc.tasks()}
            todoTasks={todoDoc.tasks()}
            today={today}
            onToggleBaseTask={handleToggleBaseTaskEstado}
            onOpenBaseTask={(task) => {
              setExpandedBaseTaskPath(task.path);
              setActiveTab('tareas');
            }}
            onToggleRecurring={(task) => handleToggle('recurring', task)}
            onToggleTodo={(task) => handleToggle('todo', task)}
          />
        ) : displayGroups.length === 0 &&
          !(activeTab === 'hoy' && upcomingBaseTasks.length > 0) ? (
          <div className="mt-10 border border-dashed border-[#292e42] p-6 text-center text-xs text-[#565f89]">
            {syncState === 'syncing'
              ? '↻ sincronizando con github...'
              : activeTab === 'proximamente'
                ? '— sin tareas en Próximamente —'
                : activeTab === 'rutinas'
                  ? '— _Rutinas.md vacío. Añade tus hábitos diarios abajo —'
                  : activeTab === 'recurrentes'
                    ? '— _Recurrentes.md vacío. Ej: **Cortar pelo** 🔁 every month —'
                    : '— sin tareas —'}
          </div>
        ) : (
          <div className="space-y-4">
            {activeTab === 'hoy' && upcomingBaseTasks.length > 0 && (
              <section className="border border-[#292e42] bg-[#131520]">
                <div className="flex items-center justify-between border-b border-[#292e42] bg-[#161826] px-3 py-1.5">
                  <span className="text-[11px] font-semibold tracking-wider text-[#f7768e] uppercase">
                    # ENTREGAS / HITOS (≤7d)
                  </span>
                  <span className="text-[10px] text-[#565f89]">
                    {upcomingBaseTasks.length}
                  </span>
                </div>
                <ul className="divide-y divide-[#1f2335]">
                  {upcomingBaseTasks.map((bt) => {
                    const countdown = formatCountdown(bt.fechaDate, today);
                    const catPill = [bt.categoriaLabel, bt.subcategoria]
                      .filter(Boolean)
                      .join(' · ');
                    const subTotal = bt.subtasks.length;
                    const subDone = bt.subtasks.filter((s) => s.done).length;
                    return (
                      <li
                        key={bt.path}
                        className="flex items-start gap-2 px-3 py-2.5 transition-colors active:bg-[#1f2335]"
                      >
                        <button
                          type="button"
                          onClick={() => handleToggleBaseTaskEstado(bt)}
                          aria-label={bt.estado ? 'Reabrir entrega' : 'Completar entrega'}
                          className={`-ml-1 shrink-0 px-1 py-0.5 text-sm font-bold tracking-tight transition ${
                            bt.estado ? 'text-[#9ece6a]' : 'text-[#f7768e]'
                          }`}
                        >
                          {bt.estado ? '[✓]' : '[ ]'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setExpandedBaseTaskPath(bt.path);
                            setActiveTab('tareas');
                          }}
                          className="min-w-0 flex-1 py-0.5 text-left"
                        >
                          <div className="text-[13px] leading-snug font-medium break-words text-[#c0caf5]">
                            {bt.name}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                            {countdown && (
                              <span
                                className={`border px-1.5 py-0.5 ${
                                  countdown.tone === 'overdue'
                                    ? 'border-[#f7768e]/50 bg-[#f7768e]/10 text-[#f7768e]'
                                    : 'border-[#e0af68]/50 bg-[#e0af68]/10 text-[#e0af68]'
                                }`}
                              >
                                {countdown.label}
                              </span>
                            )}
                            {catPill && (
                              <span
                                className={`border px-1.5 py-0.5 ${
                                  bt.isMuia
                                    ? 'border-[#bb9af7]/40 bg-[#bb9af7]/10 text-[#bb9af7]'
                                    : 'border-[#7dcfff]/40 bg-[#7dcfff]/10 text-[#7dcfff]'
                                }`}
                              >
                                {catPill}
                              </span>
                            )}
                            {subTotal > 0 && (
                              <span className="border border-[#292e42] bg-[#16161e] px-1.5 py-0.5 text-[#a9b1d6]">
                                {subDone}/{subTotal}
                              </span>
                            )}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {displayGroups.map((group) => {
              const groupPending = group.items.filter((i) => !i.done).length;
              return (
                <section key={group.id} className="border border-[#292e42] bg-[#131520]">
                  <div className="flex items-center justify-between border-b border-[#292e42] bg-[#161826] px-3 py-1.5">
                    <span
                      className={`text-[11px] font-semibold tracking-wider uppercase ${group.badgeColor}`}
                    >
                      # {group.title}
                    </span>
                    <span className="text-[10px] text-[#565f89]">
                      {groupPending}/{group.items.length}
                    </span>
                  </div>

                  <ul className="divide-y divide-[#1f2335]">
                    {(() => {
                      const indentOf = (t: TaskItem) =>
                        Math.min(3, Math.floor(t.indent.replace(/\t/g, '  ').length / 2));

                      let hiddenAboveIndent: number | null = null;
                      return group.items.map((task, idx) => {
                        const indentLevel = indentOf(task);

                        if (hiddenAboveIndent !== null) {
                          if (indentLevel > hiddenAboveIndent) {
                            return null;
                          }
                          hiddenAboveIndent = null;
                        }

                        // Count direct & nested subtasks underneath this task
                        let childTotal = 0;
                        let childDone = 0;
                        for (let j = idx + 1; j < group.items.length; j++) {
                          if (indentOf(group.items[j]) <= indentLevel) break;
                          childTotal++;
                          if (group.items[j].done) childDone++;
                        }

                        const collapseKey = `${group.docKey}:${task.section}:${task.text}:${task.occurrence}`;
                        const isCollapsed = childTotal > 0 && Boolean(collapsed[collapseKey]);
                        if (isCollapsed) {
                          hiddenAboveIndent = indentLevel;
                        }

                        const nextTask = group.items[idx + 1];
                        const nextIndent = nextTask ? indentOf(nextTask) : 0;
                        const isLastChild = indentLevel > 0 && nextIndent < indentLevel;

                        const rowKey = `${group.docKey}:${task.lineIndex}`;
                        const isEditing = editingKey === rowKey;
                        const display = parseTaskDisplay(task.text, task.done);
                        const recurringTaskKey = `${task.section}:${task.text}:${task.occurrence}`;
                        const isPendingRecurring =
                          group.docKey === 'recurring' &&
                          pendingRecurringUndo?.taskKey === recurringTaskKey;
                        const isRecurringInSchedule =
                          group.docKey === 'recurring' &&
                          (isPendingRecurring || !isTaskDueOrOverdue(task.text, today));

                        const isTodoTopLevel = group.docKey === 'todo' && indentLevel === 0;
                        const inProx = isProximamenteSection(task.section);
                        const linkedBaseTask =
                          group.docKey === 'todo' ? findLinkedBaseTask(task.text) : undefined;

                        return (
                          <SwipeableRow
                            key={`${rowKey}-${task.text}`}
                            disabled={isEditing}
                            rightLabel={
                              isTodoTopLevel
                                ? inProx
                                  ? '→ Hoy'
                                  : '→ Próx'
                                : group.docKey === 'recurring'
                                  ? isRecurringInSchedule
                                    ? '↺ a Hoy'
                                    : '✓ hecho'
                                  : task.done
                                    ? '○ reabrir'
                                    : '✓ hecho'
                            }
                            rightColorClass={
                              isTodoTopLevel
                                ? 'text-[#e0af68]'
                                : group.docKey === 'recurring'
                                  ? 'text-[#bb9af7]'
                                  : 'text-[#9ece6a]'
                            }
                            leftLabel="✎ editar"
                            leftColorClass="text-[#7aa2f7]"
                            onSwipeRight={() => {
                              if (isTodoTopLevel) {
                                handleMoveSection(
                                  task,
                                  inProx ? hoySectionName : proximamenteSectionName
                                );
                              } else {
                                handleToggle(group.docKey, task);
                              }
                            }}
                            onSwipeLeft={() => startEdit(group.docKey, task)}
                            className={`group flex items-start gap-2 px-3 py-2.5 transition-colors active:bg-[#1f2335] ${
                              task.done || isRecurringInSchedule ? 'bg-[#0f111a]/40' : ''
                            }`}
                          >
                            {indentLevel > 0 && (
                              <span
                                style={{ paddingLeft: `${(indentLevel - 1) * 14}px` }}
                                className="mt-0.5 select-none text-xs text-[#3b4261]"
                              >
                                {isLastChild ? '└─' : '├─'}
                              </span>
                            )}

                            <button
                              type="button"
                              onClick={() => handleToggle(group.docKey, task)}
                              aria-label={
                                group.docKey === 'recurring'
                                  ? isRecurringInSchedule
                                    ? 'Devolver recurrente a Hoy'
                                    : 'Completar recurrente'
                                  : task.done
                                    ? 'Desmarcar tarea'
                                    : 'Completar tarea'
                              }
                              className={`-ml-1 shrink-0 px-1 py-0.5 text-sm font-bold tracking-tight transition ${
                                group.docKey === 'recurring'
                                  ? isRecurringInSchedule
                                    ? 'text-[#9ece6a]'
                                    : 'text-[#bb9af7]'
                                  : task.done
                                    ? 'text-[#9ece6a]'
                                    : 'text-[#7aa2f7]'
                              }`}
                            >
                              {group.docKey === 'recurring'
                                ? isRecurringInSchedule
                                  ? '[✓]'
                                  : '[↻]'
                                : task.done
                                  ? '[✓]'
                                  : '[ ]'}
                            </button>

                            {isEditing ? (
                              <div className="flex flex-1 flex-col gap-2 py-0.5">
                                <input
                                  type="text"
                                  value={editingText}
                                  onChange={(e) => setEditingText(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') commitEdit(group.docKey, task);
                                    if (e.key === 'Escape') setEditingKey(null);
                                  }}
                                  autoFocus
                                  className="w-full border border-[#7aa2f7] bg-[#0f111a] px-2 py-1.5 text-xs text-[#c0caf5] focus:outline-none"
                                />
                                {/* Subtask & indent controls */}
                                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingKey(null);
                                      setSubtaskParent({ docKey: group.docKey, parent: task });
                                      window.setTimeout(() => addInputRef.current?.focus(), 40);
                                    }}
                                    className="border border-[#7dcfff]/40 bg-[#7dcfff]/10 px-2 py-1 text-[#7dcfff]"
                                  >
                                    + subtarea
                                  </button>
                                  {indentLevel < 3 && (
                                    <button
                                      type="button"
                                      onClick={() => handleIndent(group.docKey, task)}
                                      className="border border-[#292e42] bg-[#16161e] px-2 py-1 text-[#a9b1d6]"
                                    >
                                      ⇥ hacer subtarea
                                    </button>
                                  )}
                                  {indentLevel > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => handleOutdent(group.docKey, task)}
                                      className="border border-[#292e42] bg-[#16161e] px-2 py-1 text-[#a9b1d6]"
                                    >
                                      ⇤ subir nivel
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleMoveOrder(group.docKey, task, 'up')}
                                    className="border border-[#292e42] bg-[#16161e] px-2 py-1 text-[#a9b1d6] active:border-[#7aa2f7] active:text-[#7aa2f7]"
                                    aria-label="Subir tarea"
                                  >
                                    [ ↑ ]
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleMoveOrder(group.docKey, task, 'down')}
                                    className="border border-[#292e42] bg-[#16161e] px-2 py-1 text-[#a9b1d6] active:border-[#7aa2f7] active:text-[#7aa2f7]"
                                    aria-label="Bajar tarea"
                                  >
                                    [ ↓ ]
                                  </button>
                                  {group.docKey === 'todo' && indentLevel === 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleMoveSection(
                                          task,
                                          isProximamenteSection(task.section)
                                            ? hoySectionName
                                            : proximamenteSectionName
                                        )
                                      }
                                      className="border border-[#e0af68]/40 bg-[#e0af68]/10 px-2 py-1 text-[#e0af68] active:bg-[#e0af68]/20"
                                    >
                                      {isProximamenteSection(task.section)
                                        ? '[ → Hoy ]'
                                        : '[ → Próx ]'}
                                    </button>
                                  )}
                                </div>
                                <div className="flex items-center justify-between text-[11px]">
                                  <button
                                    type="button"
                                    onClick={() => handleDelete(group.docKey, task)}
                                    className="flex items-center gap-1 border border-[#f7768e]/40 px-2 py-1 text-[#f7768e] active:bg-[#f7768e]/20"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    del
                                  </button>
                                  <div className="flex gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setEditingKey(null)}
                                      className="border border-[#292e42] px-2 py-1 text-[#787c99]"
                                    >
                                      esc
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => commitEdit(group.docKey, task)}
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
                                  onClick={() => handleToggle(group.docKey, task)}
                                  className="min-w-0 flex-1 py-0.5 text-left"
                                >
                                  <div
                                    className={`text-[13px] leading-snug break-words ${
                                      task.done
                                        ? 'text-[#565f89] line-through'
                                        : linkedBaseTask
                                          ? 'font-bold text-[#ff9e64]'
                                          : 'text-[#c0caf5]'
                                    }`}
                                  >
                                    {linkedBaseTask && !task.done && (
                                      <span className="mr-1.5 text-[#ff9e64]">◆</span>
                                    )}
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

                                  {(display.dueDate ||
                                    display.recurrence ||
                                    display.doneDate ||
                                    display.tags.length > 0 ||
                                    isRecurringInSchedule) && (
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                                      {isRecurringInSchedule && (
                                        <span className="border border-[#9ece6a]/40 bg-[#9ece6a]/10 px-1.5 py-0.5 text-[#9ece6a]">
                                          en plazo
                                        </span>
                                      )}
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
                                        <span className="text-[#565f89]">✓ {display.doneDate}</span>
                                      )}
                                      {display.tags.map((tag) => (
                                        <span key={tag} className="text-[#7dcfff]">
                                          {tag}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </button>

                                {linkedBaseTask && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setExpandedBaseTaskPath(linkedBaseTask.path);
                                      setActiveTab('tareas');
                                    }}
                                    className="shrink-0 border border-[#ff9e64]/50 bg-[#ff9e64]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#ff9e64] active:bg-[#ff9e64] active:text-[#0f111a]"
                                    aria-label="Abrir nota de tarea"
                                  >
                                    ◆ nota
                                  </button>
                                )}

                                {childTotal > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => toggleCollapse(collapseKey)}
                                    className="shrink-0 border border-[#292e42] bg-[#16161e] px-1.5 py-0.5 text-[10px] text-[#7dcfff] active:border-[#7dcfff]"
                                    aria-label={
                                      isCollapsed ? 'Desplegar subtareas' : 'Ocultar subtareas'
                                    }
                                  >
                                    {isCollapsed ? '▸' : '▾'} {childDone}/{childTotal}
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => startEdit(group.docKey, task)}
                                  className="shrink-0 p-1 text-[#3b4261] hover:text-[#a9b1d6] active:text-[#7aa2f7]"
                                  aria-label="Editar tarea"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </SwipeableRow>
                        );
                      });
                    })()}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </main>

      {/* Bottom Neovim-style Quick-Add Prompt (hidden on Log, Tareas & Calendario tabs) */}
      {activeTab !== 'log' && activeTab !== 'tareas' && activeTab !== 'calendario' && (
        <form
          onSubmit={handleAdd}
          className="safe-bottom fixed inset-x-0 bottom-0 z-20 mx-auto max-w-xl border-t border-[#292e42] bg-[#0f111a]/95 px-3 pt-2 backdrop-blur-sm"
        >
          {subtaskParent ? (
            <div className="mb-1.5 flex items-center justify-between border border-[#7dcfff]/40 bg-[#7dcfff]/10 px-2 py-1 text-[11px] text-[#7dcfff]">
              <span className="truncate">
                └─ subtarea de:{' '}
                <strong>
                  {parseTaskDisplay(subtaskParent.parent.text, false)
                    .segments.map((s) => s.text)
                    .join('')}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => setSubtaskParent(null)}
                className="ml-2 shrink-0 text-[#7dcfff] hover:text-white"
                aria-label="Cancelar subtarea"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <>
              {newTargetDoc === 'recurring' && (
                <RecurrencePicker value={recurDraft} onChange={setRecurDraft} />
              )}
              <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[10px] text-[#565f89]">
                <span>target:</span>
                <select
                  value={newTargetDoc}
                  onChange={(e) => setNewTargetDoc(e.target.value as EditableDocKey)}
                  className="border border-[#292e42] bg-[#16161e] px-1.5 py-0.5 text-[11px] text-[#7aa2f7] focus:border-[#7aa2f7] focus:outline-none"
                >
                  <option value="todo">_ToDo.md</option>
                  <option value="routines">_Rutinas.md</option>
                  <option value="recurring">_Recurrentes.md</option>
                </select>
                {targetSections.length > 0 && (
                  <select
                    value={newTargetSection}
                    onChange={(e) => setNewTargetSection(e.target.value)}
                    className="border border-[#292e42] bg-[#16161e] px-1.5 py-0.5 text-[11px] text-[#e0af68] focus:border-[#7aa2f7] focus:outline-none"
                  >
                    {targetSections.map((s) => (
                      <option key={s} value={s}>
                        # {s}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </>
          )}
          <div className="flex items-center border border-[#292e42] bg-[#16161e] focus-within:border-[#7aa2f7]">
            <span className="pl-3 text-xs font-bold text-[#7aa2f7]">❯</span>
            <input
              ref={addInputRef}
              type="text"
              value={newTaskText}
              onChange={(e) => setNewTaskText(e.target.value)}
              placeholder={
                subtaskParent
                  ? 'añadir subtarea...'
                  : newTargetDoc === 'routines'
                    ? 'nuevo hábito diario...'
                    : newTargetDoc === 'recurring'
                      ? 'nombre de la tarea recurrente...'
                      : 'nueva tarea...'
              }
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
      )}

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
