export type WeekdayCode = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

const CODE_TO_DOW: Record<WeekdayCode, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

const CODE_TO_ES: Record<WeekdayCode, string> = {
  mon: 'Lun',
  tue: 'Mar',
  wed: 'Mié',
  thu: 'Jue',
  fri: 'Vie',
  sat: 'Sáb',
  sun: 'Dom',
};

const LEGACY_WEEKDAYS: Record<string, WeekdayCode> = {
  sunday: 'sun',
  sun: 'sun',
  domingo: 'sun',
  dom: 'sun',
  monday: 'mon',
  mon: 'mon',
  lunes: 'mon',
  lun: 'mon',
  tuesday: 'tue',
  tue: 'tue',
  martes: 'tue',
  mar: 'tue',
  wednesday: 'wed',
  wed: 'wed',
  miercoles: 'wed',
  miércoles: 'wed',
  mie: 'wed',
  thursday: 'thu',
  thu: 'thu',
  jueves: 'thu',
  jue: 'thu',
  friday: 'fri',
  fri: 'fri',
  viernes: 'fri',
  vie: 'fri',
  saturday: 'sat',
  sat: 'sat',
  sabado: 'sat',
  sábado: 'sat',
  sab: 'sat',
};

// Compact structured tokens:
//   @w:mon,thu   | @m:15 | @m:last | @every:14d | @y:03-15
//   @2026-12-08  (due date)
const COMPACT_DUE_RE = /(?:^|\s)@(\d{4}-\d{2}-\d{2})(?=\s|$)/;
const COMPACT_RULE_RE = /(?:^|\s)@(w:[a-z,]+|m:(?:last|\d{1,2})|every:\d+[dwmy]|y:\d{2}-\d{2})(?=\s|$)/i;

// Legacy Obsidian Tasks tokens (backward-compatible)
const LEGACY_DUE_RE = /📅\s*(\d{4}-\d{2}-\d{2})/u;
const LEGACY_RECUR_RE = /🔁\s*([^📅✅⏳🛫➕🔺⏫🔼🔽⏬#@]+)/u;
const DONE_DATE_RE = /\s*✅\s*\d{4}-\d{2}-\d{2}/gu;

export function formatIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}

export function todayIso(now: Date = new Date()): string {
  return formatIsoDate(now);
}

export function extractDueDate(text: string): string | undefined {
  const compact = text.match(COMPACT_DUE_RE);
  if (compact) return compact[1];
  const legacy = text.match(LEGACY_DUE_RE);
  return legacy ? legacy[1] : undefined;
}

export function extractCompactRule(text: string): string | undefined {
  const m = text.match(COMPACT_RULE_RE);
  return m ? m[1].toLowerCase() : undefined;
}

export function extractRecurrenceRule(text: string): string | undefined {
  const compact = extractCompactRule(text);
  if (compact) return `@${compact}`;
  const legacy = text.match(LEGACY_RECUR_RE);
  return legacy ? legacy[1].trim() : undefined;
}

/**
 * Formats a compact rule (e.g. `@w:mon,thu`, `@m:15`, `@m:last`, `@every:14d`, `@y:03-15`)
 * or legacy rule into a concise Spanish terminal badge label.
 */
export function formatRecurrenceBadge(ruleRaw: string): string {
  const r = ruleRaw.trim().toLowerCase().replace(/^@/, '');

  if (r.startsWith('w:')) {
    const days = r
      .slice(2)
      .split(',')
      .map((d) => CODE_TO_ES[d as WeekdayCode] || d)
      .filter(Boolean);
    return days.length > 0 ? days.join(', ') : 'semanal';
  }
  if (r.startsWith('m:')) {
    const val = r.slice(2);
    return val === 'last' ? 'fin de mes' : `día ${val}/mes`;
  }
  if (r.startsWith('every:')) {
    return `cada ${r.slice(6)}`;
  }
  if (r.startsWith('y:')) {
    const [mm, dd] = r.slice(2).split('-');
    return `${dd}/${mm} anual`;
  }
  return ruleRaw;
}

export function isTaskDueOrOverdue(text: string, today: string = todayIso()): boolean {
  const due = extractDueDate(text);
  if (!due) return true;
  return due <= today;
}

function addDays(base: Date, days: number): Date {
  const next = new Date(base.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

function addMonthsClamped(base: Date, months: number, targetDay?: number, useLast?: boolean): Date {
  const y = base.getFullYear();
  const m = base.getMonth() + months;
  const first = new Date(y, m, 1, 12, 0, 0);
  const maxDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const day = useLast ? maxDay : Math.min(targetDay ?? base.getDate(), maxDay);
  return new Date(first.getFullYear(), first.getMonth(), day, 12, 0, 0);
}

function nextFromCompactRule(rule: string, todayStr: string, includeToday: boolean): string {
  const today = parseIsoDate(todayStr);

  // @w:mon,thu -> next matching weekday strictly after today (or >= today if includeToday)
  if (rule.startsWith('w:')) {
    const dows = rule
      .slice(2)
      .split(',')
      .map((c) => CODE_TO_DOW[c as WeekdayCode])
      .filter((n) => n !== undefined);
    if (dows.length === 0) return formatIsoDate(addDays(today, 7));

    const startOffset = includeToday ? 0 : 1;
    for (let offset = startOffset; offset <= 7; offset++) {
      const candidate = addDays(today, offset);
      if (dows.includes(candidate.getDay())) {
        return formatIsoDate(candidate);
      }
    }
    return formatIsoDate(addDays(today, 7));
  }

  // @m:15 or @m:last
  if (rule.startsWith('m:')) {
    const val = rule.slice(2);
    const isLast = val === 'last';
    const dayNum = isLast ? 31 : Math.max(1, Math.min(31, parseInt(val, 10) || 1));

    const thisMonth = addMonthsClamped(today, 0, dayNum, isLast);
    const thisMonthIso = formatIsoDate(thisMonth);
    if ((includeToday && thisMonthIso >= todayStr) || (!includeToday && thisMonthIso > todayStr)) {
      return thisMonthIso;
    }
    return formatIsoDate(addMonthsClamped(today, 1, dayNum, isLast));
  }

  // @every:14d | @every:2w | @every:3m | @every:1y
  if (rule.startsWith('every:')) {
    const m = rule.slice(6).match(/^(\d+)([dwmy])$/);
    if (m) {
      const n = Math.max(1, parseInt(m[1], 10));
      const unit = m[2];
      if (includeToday) return todayStr;
      if (unit === 'd') return formatIsoDate(addDays(today, n));
      if (unit === 'w') return formatIsoDate(addDays(today, n * 7));
      if (unit === 'm') return formatIsoDate(addMonthsClamped(today, n));
      if (unit === 'y') {
        const next = new Date(today.getTime());
        next.setFullYear(next.getFullYear() + n);
        return formatIsoDate(next);
      }
    }
  }

  // @y:MM-DD
  if (rule.startsWith('y:')) {
    const [mm, dd] = rule.slice(2).split('-').map(Number);
    const thisYear = new Date(today.getFullYear(), (mm || 1) - 1, dd || 1, 12, 0, 0);
    const thisYearIso = formatIsoDate(thisYear);
    if ((includeToday && thisYearIso >= todayStr) || (!includeToday && thisYearIso > todayStr)) {
      return thisYearIso;
    }
    return formatIsoDate(new Date(today.getFullYear() + 1, (mm || 1) - 1, dd || 1, 12, 0, 0));
  }

  return formatIsoDate(addDays(today, 7));
}

/**
 * Converts a legacy Obsidian Tasks rule ("every week on Monday") into our compact rule
 * so both formats share the exact same deterministic scheduler.
 */
function legacyToCompactRule(ruleRaw: string, todayStr: string): string {
  const rule = ruleRaw.toLowerCase().trim();
  const countMatch = rule.match(/every\s+(\d+)\s+(day|days|week|weeks|month|months|year|years|día|días|semana|semanas|mes|meses|año|años)/i);
  const interval = countMatch ? Math.max(1, parseInt(countMatch[1], 10)) : 1;

  for (const [name, code] of Object.entries(LEGACY_WEEKDAYS)) {
    if (new RegExp(`\\b${name}\\b`, 'i').test(rule) && interval === 1) {
      return `w:${code}`;
    }
  }
  if (/month|mes/.test(rule)) {
    if (interval > 1) return `every:${interval}m`;
    const dayNum = parseIsoDate(todayStr).getDate();
    return `m:${dayNum}`;
  }
  if (/year|año/.test(rule)) {
    const d = parseIsoDate(todayStr);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `y:${mm}-${dd}`;
  }
  if (/week|semana/.test(rule)) {
    return `every:${interval}w`;
  }
  return `every:${interval}d`;
}

/**
 * Computes the next due date (YYYY-MM-DD) for either compact (`@w:mon`, `@m:15`, `@every:14d`)
 * or legacy Obsidian Tasks recurrence rules.
 */
export function computeNextDueDate(
  ruleRaw: string,
  _currentDue?: string,
  todayStr: string = todayIso(),
  includeToday = false
): string {
  const trimmed = ruleRaw.trim().toLowerCase();
  const compact = trimmed.startsWith('@') ? trimmed.slice(1) : trimmed;
  if (/^(w:|m:|every:|y:)/.test(compact)) {
    return nextFromCompactRule(compact, todayStr, includeToday);
  }
  const converted = legacyToCompactRule(trimmed, todayStr);
  return nextFromCompactRule(converted, todayStr, includeToday);
}

/**
 * Rewrites a recurring task's text with the newly scheduled due date,
 * preserving compact `@YYYY-MM-DD` (or updating legacy `📅 YYYY-MM-DD`).
 */
export function rescheduleTaskText(
  taskText: string,
  todayStr: string = todayIso()
): { nextText: string; nextDue: string } {
  const compactRule = extractCompactRule(taskText);
  const rule = compactRule ? `@${compactRule}` : extractRecurrenceRule(taskText) || '@every:7d';
  const currentDue = extractDueDate(taskText);
  const nextDue = computeNextDueDate(rule, currentDue, todayStr, false);

  let cleaned = taskText.replace(DONE_DATE_RE, '').trim();

  if (COMPACT_DUE_RE.test(cleaned)) {
    cleaned = cleaned.replace(COMPACT_DUE_RE, (m) => (m.startsWith(' ') ? ` @${nextDue}` : `@${nextDue}`));
  } else if (LEGACY_DUE_RE.test(cleaned)) {
    cleaned = cleaned.replace(LEGACY_DUE_RE, `📅 ${nextDue}`);
  } else {
    cleaned = `${cleaned} @${nextDue}`;
  }

  return { nextText: cleaned, nextDue };
}

/**
 * Reverts a recurring task's due date back to today (`@YYYY-MM-DD` or `📅 YYYY-MM-DD`),
 * preserving whichever format the task uses, or appending `@YYYY-MM-DD` if none.
 */
export function revertTaskDueToToday(
  taskText: string,
  todayStr: string = todayIso()
): string {
  let cleaned = taskText.replace(DONE_DATE_RE, '').trim();

  if (COMPACT_DUE_RE.test(cleaned)) {
    cleaned = cleaned.replace(COMPACT_DUE_RE, (m) =>
      /^\s/.test(m) ? `${m[0]}@${todayStr}` : `@${todayStr}`
    );
  } else if (LEGACY_DUE_RE.test(cleaned)) {
    cleaned = cleaned.replace(LEGACY_DUE_RE, `📅 ${todayStr}`);
  } else {
    cleaned = `${cleaned} @${todayStr}`;
  }

  return cleaned;
}

/**
 * Builds a clean compact recurring task line from title + rule (e.g. `w:mon,thu` or `m:15`).
 */
export function buildCompactRecurringTask(
  title: string,
  compactRule: string,
  todayStr: string = todayIso()
): string {
  const cleanRule = compactRule.replace(/^@/, '');
  const initialDue = computeNextDueDate(`@${cleanRule}`, undefined, todayStr, true);
  return `${title.trim()} @${cleanRule} @${initialDue}`;
}

export function getLastResetDate(content: string): string | undefined {
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fmMatch) return undefined;
  const lineMatch = fmMatch[1].match(/^last_reset:\s*(\d{4}-\d{2}-\d{2})\s*$/m);
  return lineMatch ? lineMatch[1] : undefined;
}

export function setLastResetDate(content: string, dateStr: string): string {
  const lineEnding = content.includes('\r\n') ? '\r\n' : '\n';
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (fmMatch) {
    const body = fmMatch[1];
    if (/^last_reset:/m.test(body)) {
      return content.replace(/^last_reset:.*$/m, `last_reset: ${dateStr}`);
    }
    const updatedBody = `${body}${lineEnding}last_reset: ${dateStr}`;
    return content.replace(fmMatch[1], updatedBody);
  }
  const trimmed = content.replace(/^\r?\n/, '');
  return `---${lineEnding}last_reset: ${dateStr}${lineEnding}---${lineEnding}${lineEnding}${trimmed}`;
}

export function resetRoutinesContent(
  content: string,
  todayStr: string = todayIso()
): { resetContent: string; completedNames: string[]; totalCount: number; prevDate?: string } {
  const prevDate = getLastResetDate(content);
  const completedNames: string[] = [];
  let totalCount = 0;

  const lines = content.split(/\r?\n/);
  const lineEnding = content.includes('\r\n') ? '\r\n' : '\n';
  const taskRe = /^([ \t]*[-*+]\s+\[)([ xX])(\]\s?)(.*)$/;

  const nextLines = lines.map((line) => {
    const m = line.match(taskRe);
    if (!m) return line;
    totalCount++;
    const isDone = m[2] === 'x' || m[2] === 'X';
    const cleanText = m[4].replace(DONE_DATE_RE, '').trim();
    if (isDone && cleanText) {
      completedNames.push(cleanText);
    }
    return `${m[1]} ${m[3]}${cleanText}`;
  });

  const joined = nextLines.join(lineEnding);
  const resetContent = setLastResetDate(joined, todayStr);
  return { resetContent, completedNames, totalCount, prevDate };
}

export function deriveSiblingPath(todoPath: string, filename: string): string {
  const clean = todoPath.replace(/^\/+/, '');
  const slashIdx = clean.lastIndexOf('/');
  if (slashIdx === -1) return filename;
  return `${clean.slice(0, slashIdx + 1)}${filename}`;
}
