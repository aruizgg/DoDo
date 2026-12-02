const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  sun: 0,
  domingo: 0,
  monday: 1,
  mon: 1,
  lunes: 1,
  tuesday: 2,
  tue: 2,
  martes: 2,
  wednesday: 3,
  wed: 3,
  miercoles: 3,
  miércoles: 3,
  thursday: 4,
  thu: 4,
  jueves: 4,
  friday: 5,
  fri: 5,
  viernes: 5,
  saturday: 6,
  sat: 6,
  sabado: 6,
  sábado: 6,
};

const DUE_RE = /📅\s*(\d{4}-\d{2}-\d{2})/u;
const RECUR_RE = /🔁\s*([^📅✅⏳🛫➕🔺⏫🔼🔽⏬#]+)/u;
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
  const m = text.match(DUE_RE);
  return m ? m[1] : undefined;
}

export function extractRecurrenceRule(text: string): string | undefined {
  const m = text.match(RECUR_RE);
  return m ? m[1].trim() : undefined;
}

export function isTaskDueOrOverdue(text: string, today: string = todayIso()): boolean {
  const due = extractDueDate(text);
  if (!due) return true; // No due date set yet -> surface it so user sees it
  return due <= today;
}

function addDays(base: Date, days: number): Date {
  const next = new Date(base.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

function addMonths(base: Date, months: number): Date {
  const next = new Date(base.getTime());
  const origDay = next.getDate();
  next.setDate(1);
  next.setMonth(next.getMonth() + months);
  const maxDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(origDay, maxDay));
  return next;
}

function addYears(base: Date, years: number): Date {
  const next = new Date(base.getTime());
  next.setFullYear(next.getFullYear() + years);
  return next;
}

function nextWeekdayAfter(base: Date, targetDow: number, minWeeks: number): Date {
  const currentDow = base.getDay();
  let diff = (targetDow - currentDow + 7) % 7;
  if (diff === 0) {
    diff = 7 * Math.max(1, minWeeks);
  } else if (minWeeks > 1) {
    diff += 7 * (minWeeks - 1);
  }
  return addDays(base, diff);
}

/**
 * Computes the next due date (YYYY-MM-DD) for an Obsidian Tasks recurrence rule.
 * Supports: every [N] day(s), every [N] week(s) [on Weekday], every [N] month(s),
 * every [N] year(s), and optional "when done".
 */
export function computeNextDueDate(
  ruleRaw: string,
  currentDue?: string,
  todayStr: string = todayIso()
): string {
  const rule = ruleRaw.toLowerCase().trim();
  const whenDone = rule.includes('when done');
  const todayDate = parseIsoDate(todayStr);

  // Base date: if "when done" or no currentDue, compute from today; otherwise from currentDue
  let base = whenDone || !currentDue ? todayDate : parseIsoDate(currentDue);

  const countMatch = rule.match(/every\s+(\d+)\s+(day|days|week|weeks|month|months|year|years|día|días|semana|semanas|mes|meses|año|años)/i);
  const interval = countMatch ? Math.max(1, parseInt(countMatch[1], 10)) : 1;

  // Check if a specific weekday is mentioned (e.g. "every week on Monday")
  let targetWeekday: number | undefined;
  for (const [name, dow] of Object.entries(WEEKDAYS)) {
    const re = new RegExp(`\\b${name}\\b`, 'i');
    if (re.test(rule)) {
      targetWeekday = dow;
      break;
    }
  }

  const stepOnce = (d: Date): Date => {
    if (/month|mes/.test(rule)) {
      return addMonths(d, interval);
    }
    if (/year|año/.test(rule)) {
      return addYears(d, interval);
    }
    if (/week|semana/.test(rule) || targetWeekday !== undefined) {
      if (targetWeekday !== undefined) {
        return nextWeekdayAfter(d, targetWeekday, interval);
      }
      return addDays(d, 7 * interval);
    }
    // Default: daily
    return addDays(d, interval);
  };

  let next = stepOnce(base);
  // If not "when done" and the old due date was far in the past, advance until > today
  if (!whenDone) {
    let guard = 0;
    while (formatIsoDate(next) <= todayStr && guard < 100) {
      next = stepOnce(next);
      guard++;
    }
  }

  return formatIsoDate(next);
}

/**
 * Rewrites a recurring task's text with the newly scheduled 📅 YYYY-MM-DD date,
 * stripping any old ✅ completion timestamp.
 */
export function rescheduleTaskText(
  taskText: string,
  todayStr: string = todayIso()
): { nextText: string; nextDue: string } {
  const rule = extractRecurrenceRule(taskText) || 'every week';
  const currentDue = extractDueDate(taskText);
  const nextDue = computeNextDueDate(rule, currentDue, todayStr);

  let cleaned = taskText.replace(DONE_DATE_RE, '').trim();
  if (DUE_RE.test(cleaned)) {
    cleaned = cleaned.replace(DUE_RE, `📅 ${nextDue}`);
  } else {
    cleaned = `${cleaned} 📅 ${nextDue}`;
  }
  return { nextText: cleaned, nextDue };
}

/**
 * Reads `last_reset: YYYY-MM-DD` from YAML frontmatter if present.
 */
export function getLastResetDate(content: string): string | undefined {
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fmMatch) return undefined;
  const lineMatch = fmMatch[1].match(/^last_reset:\s*(\d{4}-\d{2}-\d{2})\s*$/m);
  return lineMatch ? lineMatch[1] : undefined;
}

/**
 * Updates or inserts `last_reset: YYYY-MM-DD` in YAML frontmatter.
 */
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

/**
 * Resets all checkboxes in `_Rutinas.md` to unchecked and updates `last_reset`.
 * Returns the reset markdown and a summary of completed tasks from the previous day.
 */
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

/**
 * Derives sibling `_*.md` file paths in the same directory as the configured `_ToDo.md`.
 */
export function deriveSiblingPath(todoPath: string, filename: string): string {
  const clean = todoPath.replace(/^\/+/, '');
  const slashIdx = clean.lastIndexOf('/');
  if (slashIdx === -1) return filename;
  return `${clean.slice(0, slashIdx + 1)}${filename}`;
}
