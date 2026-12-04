import { useMemo, useState } from 'react';
import { formatCountdown, type BaseTask } from '../lib/baseTasks';
import type { TaskItem } from '../lib/markdown';
import { extractDueDate } from '../lib/recurrence';
import { parseTaskDisplay } from '../lib/taskDisplay';

export type CalendarEntry =
  | {
      kind: 'base';
      date: string;
      title: string;
      done: boolean;
      category: string;
      isMuia: boolean;
      baseTask: BaseTask;
    }
  | {
      kind: 'recurring';
      date: string;
      title: string;
      recurrence?: string;
      done: false;
      task: TaskItem;
    }
  | {
      kind: 'todo';
      date: string;
      title: string;
      done: boolean;
      task: TaskItem;
    };

export interface CalendarViewProps {
  baseTasks: BaseTask[];
  recurringTasks: TaskItem[];
  todoTasks: TaskItem[];
  today: string;
  onToggleBaseTask: (task: BaseTask) => void;
  onOpenBaseTask: (task: BaseTask) => void;
  onToggleRecurring: (task: TaskItem) => void;
  onToggleTodo: (task: TaskItem) => void;
}

const MONTH_NAMES = [
  'ENERO',
  'FEBRERO',
  'MARZO',
  'ABRIL',
  'MAYO',
  'JUNIO',
  'JULIO',
  'AGOSTO',
  'SEPTIEMBRE',
  'OCTUBRE',
  'NOVIEMBRE',
  'DICIEMBRE',
] as const;

const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'] as const;

function parseIsoDate(iso: string): { year: number; month: number; day: number } {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    return { year: Number(m[1]), month: Number(m[2]) - 1, day: Number(m[3]) };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth(), day: now.getDate() };
}

function toIsoDate(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, '0');
  const m = String(month + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function cleanTaskTitle(rawText: string, isDone: boolean): { title: string; recurrence?: string } {
  const parsed = parseTaskDisplay(rawText, isDone);
  const title = parsed.segments
    .map((s) => s.text)
    .join('')
    .trim();
  return { title: title || rawText, recurrence: parsed.recurrence };
}

interface DayCell {
  iso: string;
  day: number;
  inCurrentMonth: boolean;
}

function buildMonthGrid(year: number, month: number): DayCell[] {
  // Monday-first: JS getDay() returns 0=Sun..6=Sat -> convert to 0=Mon..6=Sun
  const firstDow = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevMonthDate = new Date(year, month, 0);
  const prevYear = prevMonthDate.getFullYear();
  const prevMonth = prevMonthDate.getMonth();
  const daysInPrevMonth = prevMonthDate.getDate();

  const nextMonthDate = new Date(year, month + 1, 1);
  const nextYear = nextMonthDate.getFullYear();
  const nextMonth = nextMonthDate.getMonth();

  const cells: DayCell[] = [];

  for (let i = firstDow - 1; i >= 0; i--) {
    const day = daysInPrevMonth - i;
    cells.push({
      iso: toIsoDate(prevYear, prevMonth, day),
      day,
      inCurrentMonth: false,
    });
  }

  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({
      iso: toIsoDate(year, month, day),
      day,
      inCurrentMonth: true,
    });
  }

  const trailing = (7 - (cells.length % 7)) % 7;
  for (let day = 1; day <= trailing; day++) {
    cells.push({
      iso: toIsoDate(nextYear, nextMonth, day),
      day,
      inCurrentMonth: false,
    });
  }

  return cells;
}

function getDotColors(entries: CalendarEntry[], date: string, today: string): string[] {
  if (entries.length === 0) return [];
  const allDone = entries.every((e) => e.done);
  if (allDone) {
    return entries.slice(0, 3).map(() => 'bg-[#9ece6a]');
  }

  // Prioritize pending & overdue dots first so they are always visible within the 3-dot cap
  const sorted = [...entries].sort((a, b) => {
    const score = (e: CalendarEntry) => {
      if (!e.done && date < today) return 0;
      if (!e.done && e.kind === 'base') return 1;
      if (!e.done && e.kind === 'recurring') return 2;
      if (!e.done) return 3;
      return 4;
    };
    return score(a) - score(b);
  });

  return sorted.slice(0, 3).map((entry) => {
    if (entry.done) return 'bg-[#9ece6a]';
    if (date < today) return 'bg-[#f7768e]';
    if (entry.kind === 'base') return 'bg-[#ff9e64]';
    if (entry.kind === 'recurring') return 'bg-[#bb9af7]';
    return 'bg-[#e0af68]';
  });
}

export function CalendarView({
  baseTasks,
  recurringTasks,
  todoTasks,
  today,
  onToggleBaseTask,
  onOpenBaseTask,
  onToggleRecurring,
  onToggleTodo,
}: CalendarViewProps) {
  const todayParts = useMemo(() => parseIsoDate(today), [today]);
  const [viewYear, setViewYear] = useState<number>(todayParts.year);
  const [viewMonth, setViewMonth] = useState<number>(todayParts.month);
  const [selectedDate, setSelectedDate] = useState<string>(today);

  const entriesByDate = useMemo(() => {
    const map = new Map<string, CalendarEntry[]>();
    const push = (date: string, entry: CalendarEntry) => {
      const list = map.get(date);
      if (list) {
        list.push(entry);
      } else {
        map.set(date, [entry]);
      }
    };

    for (const t of baseTasks) {
      if (!t.fechaDate) continue;
      push(t.fechaDate, {
        kind: 'base',
        date: t.fechaDate,
        title: t.name,
        done: t.estado,
        category: t.categoriaLabel,
        isMuia: t.isMuia,
        baseTask: t,
      });
    }

    for (const t of recurringTasks) {
      const date = extractDueDate(t.text);
      if (!date) continue;
      const { title, recurrence } = cleanTaskTitle(t.text, false);
      push(date, {
        kind: 'recurring',
        date,
        title,
        recurrence,
        done: false,
        task: t,
      });
    }

    for (const t of todoTasks) {
      const date = extractDueDate(t.text);
      if (!date) continue;
      const { title } = cleanTaskTitle(t.text, t.done);
      push(date, {
        kind: 'todo',
        date,
        title,
        done: t.done,
        task: t,
      });
    }

    return map;
  }, [baseTasks, recurringTasks, todoTasks]);

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const selectedEntries = useMemo(
    () => entriesByDate.get(selectedDate) ?? [],
    [entriesByDate, selectedDate]
  );

  const monthPrefix = `${String(viewYear).padStart(4, '0')}-${String(viewMonth + 1).padStart(2, '0')}-`;

  const monthEntries = useMemo(() => {
    const items: CalendarEntry[] = [];
    for (const [date, list] of entriesByDate.entries()) {
      if (date.startsWith(monthPrefix)) {
        items.push(...list);
      }
    }
    items.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (a.done !== b.done) return a.done ? 1 : -1;
      return a.title.localeCompare(b.title, 'es', { sensitivity: 'base' });
    });
    return items;
  }, [entriesByDate, monthPrefix]);

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const goToday = () => {
    const p = parseIsoDate(today);
    setViewYear(p.year);
    setViewMonth(p.month);
    setSelectedDate(today);
  };

  const handleSelectCell = (cell: DayCell) => {
    setSelectedDate(cell.iso);
    if (!cell.inCurrentMonth) {
      const p = parseIsoDate(cell.iso);
      setViewYear(p.year);
      setViewMonth(p.month);
    }
  };

  const monthName = MONTH_NAMES[viewMonth];
  const isViewingTodayMonth = viewYear === todayParts.year && viewMonth === todayParts.month;

  return (
    <div className="space-y-4 font-mono">
      {/* Calendar Card */}
      <section className="border border-[#292e42] bg-[#131520]">
        {/* Top Navigation Bar */}
        <div className="flex items-center justify-between gap-2 border-b border-[#292e42] bg-[#161826] px-2.5 py-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={goPrevMonth}
              aria-label="Mes anterior"
              className="border border-[#292e42] bg-[#0f111a] px-2 py-1 text-xs text-[#a9b1d6] transition hover:border-[#7aa2f7] hover:text-[#7aa2f7] active:bg-[#7aa2f7] active:text-[#0f111a]"
            >
              [ ← ]
            </button>
            <span className="px-1.5 text-xs font-bold tracking-wider text-[#c0caf5] uppercase">
              {monthName} {viewYear}
            </span>
            <button
              type="button"
              onClick={goNextMonth}
              aria-label="Mes siguiente"
              className="border border-[#292e42] bg-[#0f111a] px-2 py-1 text-xs text-[#a9b1d6] transition hover:border-[#7aa2f7] hover:text-[#7aa2f7] active:bg-[#7aa2f7] active:text-[#0f111a]"
            >
              [ → ]
            </button>
          </div>

          <button
            type="button"
            onClick={goToday}
            className={`border px-2 py-1 text-[11px] font-semibold transition ${
              isViewingTodayMonth && selectedDate === today
                ? 'border-[#7aa2f7]/40 bg-[#7aa2f7]/10 text-[#7aa2f7]'
                : 'border-[#292e42] bg-[#0f111a] text-[#a9b1d6] hover:border-[#7aa2f7] hover:text-[#7aa2f7] active:bg-[#7aa2f7] active:text-[#0f111a]'
            }`}
          >
            [ hoy ]
          </button>
        </div>

        {/* Weekday Headers */}
        <div className="grid grid-cols-7 border-b border-[#1f2335] bg-[#16161e] text-center text-[10px] font-semibold tracking-wider text-[#565f89]">
          {WEEKDAYS.map((wd, idx) => (
            <div
              key={wd}
              className={`border-r border-[#1f2335] py-1.5 last:border-r-0 ${
                idx >= 5 ? 'text-[#7aa2f7]/70' : ''
              }`}
            >
              {wd}
            </div>
          ))}
        </div>

        {/* 7-column Monday-first Grid */}
        <div className="grid grid-cols-7 bg-[#131520]">
          {cells.map((cell) => {
            const entries = entriesByDate.get(cell.iso) ?? [];
            const isToday = cell.iso === today;
            const isSelected = cell.iso === selectedDate;
            const dots = getDotColors(entries, cell.iso, today);

            return (
              <button
                key={cell.iso}
                type="button"
                onClick={() => handleSelectCell(cell)}
                aria-label={`${cell.iso}${entries.length > 0 ? `, ${entries.length} tareas` : ''}`}
                className={`relative flex min-h-[48px] flex-col items-center justify-between border-r border-b border-[#1f2335] px-1 py-1.5 text-center transition focus:outline-none [&:nth-child(7n)]:border-r-0 ${
                  isSelected
                    ? 'z-10 bg-[#7aa2f7]/20 ring-1 ring-[#7aa2f7] ring-inset'
                    : isToday
                      ? 'bg-[#7aa2f7]/8 ring-1 ring-[#7aa2f7]/60 ring-inset'
                      : cell.inCurrentMonth
                        ? 'hover:bg-[#1f2335]/60'
                        : 'bg-[#0f111a]/60 hover:bg-[#1f2335]/40'
                }`}
              >
                <span
                  className={`flex h-5 min-w-[20px] items-center justify-center px-1 text-xs leading-none ${
                    isToday
                      ? 'bg-[#7aa2f7] font-bold text-[#0f111a]'
                      : isSelected
                        ? 'font-bold text-[#c0caf5]'
                        : cell.inCurrentMonth
                          ? 'text-[#a9b1d6]'
                          : 'text-[#414868]'
                  }`}
                >
                  {cell.day}
                </span>

                <div className="mt-1 flex h-2 items-center justify-center gap-1">
                  {dots.map((colorClass, i) => (
                    <span key={i} className={`h-1.5 w-1.5 ${colorClass}`} />
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Selected Day Panel */}
      <section className="border border-[#292e42] bg-[#131520]">
        <div className="flex items-center justify-between border-b border-[#292e42] bg-[#161826] px-3 py-1.5">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold tracking-wider text-[#7aa2f7] uppercase">
              # {selectedDate}
            </span>
            {selectedDate === today && (
              <span className="border border-[#7aa2f7]/50 bg-[#7aa2f7]/15 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-[#7aa2f7] uppercase">
                hoy
              </span>
            )}
          </div>
          <span className="text-[10px] text-[#565f89]">
            {selectedEntries.length} {selectedEntries.length === 1 ? 'tarea' : 'tareas'}
          </span>
        </div>

        {selectedEntries.length > 0 ? (
          <ul className="divide-y divide-[#1f2335]">
            {selectedEntries.map((entry, idx) => {
              if (entry.kind === 'base') {
                const bt = entry.baseTask;
                const countdown = !bt.estado ? formatCountdown(bt.fechaDate, today) : null;
                const catPill = [bt.categoriaLabel, bt.subcategoria].filter(Boolean).join(' · ');
                return (
                  <li
                    key={`base:${bt.path}`}
                    className={`flex items-start gap-2 px-3 py-2.5 transition-colors active:bg-[#1f2335] ${
                      bt.estado ? 'bg-[#0f111a]/40' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onToggleBaseTask(bt)}
                      aria-label={bt.estado ? 'Reabrir tarea' : 'Completar tarea'}
                      className={`-ml-1 shrink-0 px-1 py-0.5 text-sm font-bold tracking-tight transition ${
                        bt.estado ? 'text-[#9ece6a]' : 'text-[#ff9e64]'
                      }`}
                    >
                      {bt.estado ? '[✓]' : '[ ]'}
                    </button>

                    <div className="min-w-0 flex-1 py-0.5">
                      <div
                        className={`text-[13px] leading-snug break-words ${
                          bt.estado
                            ? 'text-[#565f89] line-through'
                            : 'font-bold text-[#ff9e64]'
                        }`}
                      >
                        {entry.title}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                        {catPill && (
                          <span
                            className={`border px-1.5 py-0.5 ${
                              entry.isMuia
                                ? 'border-[#bb9af7]/40 bg-[#bb9af7]/10 text-[#bb9af7]'
                                : 'border-[#7dcfff]/40 bg-[#7dcfff]/10 text-[#7dcfff]'
                            }`}
                          >
                            {catPill}
                          </span>
                        )}
                        {countdown && countdown.tone === 'overdue' && (
                          <span className="border border-[#f7768e]/50 bg-[#f7768e]/10 px-1.5 py-0.5 text-[#f7768e]">
                            {countdown.label}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenBaseTask(bt)}
                      className="shrink-0 border border-[#ff9e64]/50 bg-[#ff9e64]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#ff9e64] active:bg-[#ff9e64] active:text-[#0f111a]"
                      aria-label={`Abrir nota ${bt.name}`}
                    >
                      [ ◆ nota ]
                    </button>
                  </li>
                );
              }

              if (entry.kind === 'recurring') {
                const isOverdue = entry.date < today;
                return (
                  <li
                    key={`rec:${entry.task.lineIndex}:${idx}`}
                    className="flex items-start gap-2 px-3 py-2.5 transition-colors active:bg-[#1f2335]"
                  >
                    <button
                      type="button"
                      onClick={() => onToggleRecurring(entry.task)}
                      aria-label="Completar o reprogramar recurrente"
                      className="-ml-1 shrink-0 px-1 py-0.5 text-sm font-bold tracking-tight text-[#bb9af7] transition"
                    >
                      [↻]
                    </button>

                    <div className="min-w-0 flex-1 py-0.5">
                      <div className="text-[13px] leading-snug break-words text-[#c0caf5]">
                        {entry.title}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                        <span className="border border-[#bb9af7]/40 bg-[#bb9af7]/10 px-1.5 py-0.5 text-[#bb9af7]">
                          ↻ {entry.recurrence || 'recurrente'}
                        </span>
                        {isOverdue && (
                          <span className="border border-[#f7768e]/50 bg-[#f7768e]/10 px-1.5 py-0.5 text-[#f7768e]">
                            vencida
                          </span>
                        )}
                      </div>
                    </div>
                  </li>
                );
              }

              const isOverdue = !entry.done && entry.date < today;
              return (
                <li
                  key={`todo:${entry.task.lineIndex}:${idx}`}
                  className={`flex items-start gap-2 px-3 py-2.5 transition-colors active:bg-[#1f2335] ${
                    entry.done ? 'bg-[#0f111a]/40' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onToggleTodo(entry.task)}
                    aria-label={entry.done ? 'Desmarcar tarea' : 'Completar tarea'}
                    className={`-ml-1 shrink-0 px-1 py-0.5 text-sm font-bold tracking-tight transition ${
                      entry.done ? 'text-[#9ece6a]' : 'text-[#7aa2f7]'
                    }`}
                  >
                    {entry.done ? '[✓]' : '[ ]'}
                  </button>

                  <div className="min-w-0 flex-1 py-0.5">
                    <div
                      className={`text-[13px] leading-snug break-words ${
                        entry.done ? 'text-[#565f89] line-through' : 'text-[#c0caf5]'
                      }`}
                    >
                      {entry.title}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className="border border-[#e0af68]/40 bg-[#e0af68]/10 px-1.5 py-0.5 text-[#e0af68]">
                        {entry.task.section || 'todo'}
                      </span>
                      {isOverdue && (
                        <span className="border border-[#f7768e]/50 bg-[#f7768e]/10 px-1.5 py-0.5 text-[#f7768e]">
                          vencida
                        </span>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="px-3 py-5 text-center text-xs text-[#565f89]">
            — sin tareas con fecha este día —
          </div>
        )}
      </section>

      {/* Compact Month Summary when selectedDate has 0 items */}
      {selectedEntries.length === 0 && (
        <section className="border border-[#292e42] bg-[#131520]">
          <div className="flex items-center justify-between border-b border-[#292e42] bg-[#161826] px-3 py-1.5">
            <span className="text-[11px] font-semibold tracking-wider text-[#a9b1d6] uppercase">
              # EN {monthName}
            </span>
            <span className="text-[10px] text-[#565f89]">{monthEntries.length}</span>
          </div>

          {monthEntries.length === 0 ? (
            <div className="px-3 py-4 text-center text-xs text-[#565f89]">
              — sin tareas con fecha en {monthName.toLowerCase()} —
            </div>
          ) : (
            <ul className="divide-y divide-[#1f2335]">
              {monthEntries.map((entry, idx) => {
                const dayNum = entry.date.slice(8, 10);
                const isOverdue = !entry.done && entry.date < today;
                const dotColor = entry.done
                  ? 'bg-[#9ece6a]'
                  : isOverdue
                    ? 'bg-[#f7768e]'
                    : entry.kind === 'base'
                      ? 'bg-[#ff9e64]'
                      : entry.kind === 'recurring'
                        ? 'bg-[#bb9af7]'
                        : 'bg-[#e0af68]';

                return (
                  <li
                    key={`month:${entry.kind}:${entry.date}:${idx}`}
                    className="flex items-center gap-2 px-3 py-2 transition-colors active:bg-[#1f2335]"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedDate(entry.date)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <span className={`h-1.5 w-1.5 shrink-0 ${dotColor}`} />
                      <span className="shrink-0 text-[11px] font-semibold text-[#7aa2f7]">
                        {dayNum}
                      </span>
                      <span
                        className={`min-w-0 flex-1 truncate text-xs ${
                          entry.done
                            ? 'text-[#565f89] line-through'
                            : entry.kind === 'base'
                              ? 'font-semibold text-[#ff9e64]'
                              : 'text-[#c0caf5]'
                        }`}
                      >
                        {entry.title}
                      </span>
                      {entry.kind === 'base' && entry.category && (
                        <span
                          className={`shrink-0 border px-1 py-0.5 text-[9px] ${
                            entry.isMuia
                              ? 'border-[#bb9af7]/40 bg-[#bb9af7]/10 text-[#bb9af7]'
                              : 'border-[#7dcfff]/40 bg-[#7dcfff]/10 text-[#7dcfff]'
                          }`}
                        >
                          {entry.category}
                        </span>
                      )}
                      {entry.kind === 'recurring' && (
                        <span className="shrink-0 border border-[#bb9af7]/40 bg-[#bb9af7]/10 px-1 py-0.5 text-[9px] text-[#bb9af7]">
                          ↻
                        </span>
                      )}
                    </button>

                    {entry.kind === 'base' && (
                      <button
                        type="button"
                        onClick={() => onOpenBaseTask(entry.baseTask)}
                        className="shrink-0 border border-[#ff9e64]/50 bg-[#ff9e64]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#ff9e64] active:bg-[#ff9e64] active:text-[#0f111a]"
                        aria-label={`Abrir nota ${entry.baseTask.name}`}
                      >
                        ◆ nota
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
