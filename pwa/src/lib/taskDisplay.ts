import { formatRecurrenceBadge } from './recurrence';

export interface ParsedTaskDisplay {
  segments: { text: string; bold: boolean }[];
  dueDate?: string;
  isOverdue?: boolean;
  recurrence?: string;
  doneDate?: string;
  tags: string[];
}

const COMPACT_DUE_RE = /(?:^|\s)@(\d{4}-\d{2}-\d{2})(?=\s|$)/;
const COMPACT_RULE_RE = /(?:^|\s)@(w:[a-z,]+|m:(?:last|\d{1,2})|every:\d+[dwmy]|y:\d{2}-\d{2})(?=\s|$)/i;
const LEGACY_DUE_RE = /📅\s*(\d{4}-\d{2}-\d{2})/u;
const DONE_RE = /✅\s*(\d{4}-\d{2}-\d{2})/u;
const LEGACY_RECUR_RE = /🔁\s*([^📅✅⏳🛫➕🔺⏫🔼🔽⏬#@]+)/u;
const TAG_RE = /(?:^|\s)(#[a-zA-Z0-9_\-/]+)/g;

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseBoldSegments(text: string): { text: string; bold: boolean }[] {
  const parts: { text: string; bold: boolean }[] = [];
  const regex = /\*\*(.+?)\*\*/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push({ text: text.slice(lastIdx, match.index), bold: false });
    }
    parts.push({ text: match[1], bold: true });
    lastIdx = regex.lastIndex;
  }
  if (lastIdx < text.length) {
    parts.push({ text: text.slice(lastIdx), bold: false });
  }
  return parts.length > 0 ? parts : [{ text, bold: false }];
}

export function parseTaskDisplay(rawText: string, isDone: boolean): ParsedTaskDisplay {
  let clean = rawText;

  let dueDate: string | undefined;
  const compactDue = clean.match(COMPACT_DUE_RE);
  if (compactDue) {
    dueDate = compactDue[1];
    clean = clean.replace(COMPACT_DUE_RE, ' ');
  } else {
    const legacyDue = clean.match(LEGACY_DUE_RE);
    if (legacyDue) {
      dueDate = legacyDue[1];
      clean = clean.replace(LEGACY_DUE_RE, ' ');
    }
  }

  let doneDate: string | undefined;
  const doneMatch = clean.match(DONE_RE);
  if (doneMatch) {
    doneDate = doneMatch[1];
    clean = clean.replace(DONE_RE, ' ');
  }

  let recurrence: string | undefined;
  const compactRule = clean.match(COMPACT_RULE_RE);
  if (compactRule) {
    recurrence = formatRecurrenceBadge(`@${compactRule[1]}`);
    clean = clean.replace(COMPACT_RULE_RE, ' ');
  } else {
    const legacyRecur = clean.match(LEGACY_RECUR_RE);
    if (legacyRecur) {
      recurrence = formatRecurrenceBadge(legacyRecur[1].trim());
      clean = clean.replace(LEGACY_RECUR_RE, ' ');
    }
  }

  const tags: string[] = [];
  clean = clean.replace(TAG_RE, (full, tag: string) => {
    tags.push(tag);
    return full.startsWith(' ') ? ' ' : '';
  });

  clean = clean.replace(/\s+/g, ' ').trim();

  const isOverdue = Boolean(dueDate && !isDone && dueDate < todayIso());

  return {
    segments: parseBoldSegments(clean || rawText),
    dueDate,
    isOverdue,
    recurrence,
    doneDate,
    tags,
  };
}
