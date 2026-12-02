import { computeNextDueDate, type WeekdayCode } from '../lib/recurrence';

export type RecurrenceMode = 'weekly' | 'monthly' | 'interval' | 'yearly';

export interface RecurrenceDraft {
  mode: RecurrenceMode;
  weekdays: WeekdayCode[];
  monthDay: number;
  monthLast: boolean;
  intervalDays: number;
  yearMonth: number;
  yearDay: number;
}

const WEEKDAY_ITEMS: { code: WeekdayCode; label: string }[] = [
  { code: 'mon', label: 'L' },
  { code: 'tue', label: 'M' },
  { code: 'wed', label: 'X' },
  { code: 'thu', label: 'J' },
  { code: 'fri', label: 'V' },
  { code: 'sat', label: 'S' },
  { code: 'sun', label: 'D' },
];

export function defaultRecurrenceDraft(): RecurrenceDraft {
  const now = new Date();
  return {
    mode: 'weekly',
    weekdays: ['mon'],
    monthDay: now.getDate(),
    monthLast: false,
    intervalDays: 14,
    yearMonth: now.getMonth() + 1,
    yearDay: now.getDate(),
  };
}

export function draftToCompactRule(d: RecurrenceDraft): string {
  switch (d.mode) {
    case 'weekly': {
      const days = d.weekdays.length > 0 ? d.weekdays : (['mon'] as WeekdayCode[]);
      return `w:${days.join(',')}`;
    }
    case 'monthly':
      return d.monthLast ? 'm:last' : `m:${Math.max(1, Math.min(31, d.monthDay || 1))}`;
    case 'interval':
      return `every:${Math.max(1, d.intervalDays || 1)}d`;
    case 'yearly': {
      const mm = String(Math.max(1, Math.min(12, d.yearMonth || 1))).padStart(2, '0');
      const dd = String(Math.max(1, Math.min(31, d.yearDay || 1))).padStart(2, '0');
      return `y:${mm}-${dd}`;
    }
  }
}

interface RecurrencePickerProps {
  value: RecurrenceDraft;
  onChange: (next: RecurrenceDraft) => void;
}

export function RecurrencePicker({ value, onChange }: RecurrencePickerProps) {
  const rule = draftToCompactRule(value);
  const nextDue = computeNextDueDate(`@${rule}`, undefined, undefined, true);

  const toggleDay = (code: WeekdayCode) => {
    const exists = value.weekdays.includes(code);
    let nextDays: WeekdayCode[];
    if (exists) {
      nextDays = value.weekdays.filter((d) => d !== code);
      if (nextDays.length === 0) nextDays = [code]; // Keep at least one day
    } else {
      nextDays = [...value.weekdays, code];
      // Preserve Mon..Sun order
      const order: WeekdayCode[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
      nextDays.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    }
    onChange({ ...value, weekdays: nextDays });
  };

  const modes: { id: RecurrenceMode; label: string }[] = [
    { id: 'weekly', label: 'semanal' },
    { id: 'monthly', label: 'mensual' },
    { id: 'interval', label: 'cada N d' },
    { id: 'yearly', label: 'anual' },
  ];

  return (
    <div className="mb-2 border border-[#292e42] bg-[#131520] p-2">
      {/* Mode selector + live preview */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex gap-1">
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onChange({ ...value, mode: m.id })}
              className={`border px-2 py-0.5 text-[10px] uppercase transition ${
                value.mode === m.id
                  ? 'border-[#bb9af7] bg-[#bb9af7]/15 font-semibold text-[#bb9af7]'
                  : 'border-[#292e42] text-[#565f89] hover:text-[#a9b1d6]'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <span className="text-[10px] text-[#7aa2f7]">
          @{rule} · {nextDue}
        </span>
      </div>

      {/* Mode-specific controls */}
      {value.mode === 'weekly' && (
        <div className="flex items-center gap-1">
          {WEEKDAY_ITEMS.map((d) => {
            const active = value.weekdays.includes(d.code);
            return (
              <button
                key={d.code}
                type="button"
                onClick={() => toggleDay(d.code)}
                className={`flex-1 border py-1 text-center text-[11px] font-semibold transition ${
                  active
                    ? 'border-[#7aa2f7] bg-[#7aa2f7]/20 text-[#7aa2f7]'
                    : 'border-[#292e42] bg-[#16161e] text-[#565f89]'
                }`}
              >
                {d.label}
              </button>
            );
          })}
        </div>
      )}

      {value.mode === 'monthly' && (
        <div className="flex items-center gap-2 text-[11px] text-[#a9b1d6]">
          <span>día del mes:</span>
          <input
            type="number"
            min={1}
            max={31}
            disabled={value.monthLast}
            value={value.monthDay}
            onChange={(e) =>
              onChange({
                ...value,
                monthDay: Math.max(1, Math.min(31, parseInt(e.target.value, 10) || 1)),
              })
            }
            className="w-14 border border-[#292e42] bg-[#16161e] px-2 py-1 text-center text-xs text-[#c0caf5] focus:border-[#7aa2f7] focus:outline-none disabled:opacity-40"
          />
          <button
            type="button"
            onClick={() => onChange({ ...value, monthLast: !value.monthLast })}
            className={`border px-2 py-1 text-[10px] uppercase ${
              value.monthLast
                ? 'border-[#7aa2f7] bg-[#7aa2f7]/20 text-[#7aa2f7]'
                : 'border-[#292e42] text-[#565f89]'
            }`}
          >
            último día
          </button>
        </div>
      )}

      {value.mode === 'interval' && (
        <div className="flex items-center gap-2 text-[11px] text-[#a9b1d6]">
          <span>repetir cada</span>
          <input
            type="number"
            min={1}
            max={365}
            value={value.intervalDays}
            onChange={(e) =>
              onChange({
                ...value,
                intervalDays: Math.max(1, Math.min(365, parseInt(e.target.value, 10) || 1)),
              })
            }
            className="w-16 border border-[#292e42] bg-[#16161e] px-2 py-1 text-center text-xs text-[#c0caf5] focus:border-[#7aa2f7] focus:outline-none"
          />
          <span>días (desde completado)</span>
        </div>
      )}

      {value.mode === 'yearly' && (
        <div className="flex items-center gap-2 text-[11px] text-[#a9b1d6]">
          <span>día:</span>
          <input
            type="number"
            min={1}
            max={31}
            value={value.yearDay}
            onChange={(e) =>
              onChange({
                ...value,
                yearDay: Math.max(1, Math.min(31, parseInt(e.target.value, 10) || 1)),
              })
            }
            className="w-14 border border-[#292e42] bg-[#16161e] px-2 py-1 text-center text-xs text-[#c0caf5] focus:border-[#7aa2f7] focus:outline-none"
          />
          <span>mes:</span>
          <input
            type="number"
            min={1}
            max={12}
            value={value.yearMonth}
            onChange={(e) =>
              onChange({
                ...value,
                yearMonth: Math.max(1, Math.min(12, parseInt(e.target.value, 10) || 1)),
              })
            }
            className="w-14 border border-[#292e42] bg-[#16161e] px-2 py-1 text-center text-xs text-[#c0caf5] focus:border-[#7aa2f7] focus:outline-none"
          />
        </div>
      )}
    </div>
  );
}
