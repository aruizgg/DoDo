import { MarkdownDocument, type TaskItem } from './markdown';
import { todayIso } from './recurrence';

export interface BaseTask {
  path: string;
  name: string;
  sha: string;
  rawContent: string;
  fecha: string;
  fechaDate: string;
  categoriaRaw: string;
  categoriaLabel: string;
  isMuia: boolean;
  subcategoria: string;
  estado: boolean;
  notesBody: string;
  subtasks: TaskItem[];
}

export interface BaseTaskFrontmatterPatch {
  estado?: boolean;
  fecha?: string;
  categoria?: string;
  subcategoria?: string;
}

export interface CountdownBadge {
  label: string;
  tone: 'overdue' | 'soon' | 'future';
}

function unquoteYaml(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null' || trimmed === '~') return '';
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim();
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'").trim();
  }
  return trimmed;
}

function formatYamlScalar(val: string): string {
  const clean = unquoteYaml(val);
  if (!clean) return '';
  if (
    clean.includes('[[') ||
    clean.includes(']]') ||
    /[:#[\]{},&*!?|>'"%@`]/.test(clean)
  ) {
    const escaped = clean.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return ` "${escaped}"`;
  }
  return ` ${clean}`;
}

function cleanCategoryLabel(raw: string): string {
  let s = raw.trim();
  if (!s) return '';
  if (s.startsWith('[[') && s.endsWith(']]')) {
    s = s.slice(2, -2).trim();
  }
  const pipeIdx = s.indexOf('|');
  if (pipeIdx !== -1) {
    s = s.slice(pipeIdx + 1).trim();
  }
  s = s.replace(/\.base$/i, '').trim();
  return s;
}

function extractNameFromPath(path: string): string {
  const base = path.split('/').pop() || path;
  return base.replace(/\.md$/i, '');
}

interface FrontmatterSplit {
  hasFrontmatter: boolean;
  lineEnding: string;
  fmLines: string[];
  afterFrontmatter: string;
}

function splitFrontmatter(rawContent: string): FrontmatterSplit {
  const lineEnding = rawContent.includes('\r\n') ? '\r\n' : '\n';
  const openMatch = rawContent.match(/^---[ \t]*(\r?\n)/);
  if (!openMatch) {
    return {
      hasFrontmatter: false,
      lineEnding,
      fmLines: [],
      afterFrontmatter: rawContent,
    };
  }

  const startIdx = openMatch[0].length;
  const rest = rawContent.slice(startIdx);
  const closeMatch = rest.match(/^---[ \t]*(?:\r?\n|$)/m);
  if (!closeMatch || closeMatch.index === undefined) {
    return {
      hasFrontmatter: false,
      lineEnding,
      fmLines: [],
      afterFrontmatter: rawContent,
    };
  }

  const fmBlock = rest.slice(0, closeMatch.index);
  const fmLines =
    fmBlock.length === 0 ? [] : fmBlock.replace(/\r?\n$/, '').split(/\r?\n/);
  const afterFrontmatter = rest.slice(closeMatch.index + closeMatch[0].length);

  return {
    hasFrontmatter: true,
    lineEnding,
    fmLines,
    afterFrontmatter,
  };
}

function extractNotesBody(afterFrontmatter: string): string {
  const lines = afterFrontmatter.split(/\r?\n/);
  const subtareasIdx = lines.findIndex((l) => /^#{1,6}\s+subtareas\s*$/i.test(l.trim()));
  const slice = subtareasIdx === -1 ? lines : lines.slice(0, subtareasIdx);

  let start = 0;
  while (start < slice.length && slice[start].trim() === '') {
    start++;
  }
  if (start < slice.length && /^#{1,6}\s+notas\s*$/i.test(slice[start].trim())) {
    start++;
  }
  return slice.slice(start).join('\n').trim();
}

function normalizeYamlKey(key: string): string {
  return key
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function parseBaseTask(path: string, sha: string, rawContent: string): BaseTask {
  const { fmLines, afterFrontmatter } = splitFrontmatter(rawContent);

  let fecha = '';
  let categoriaRaw = '';
  let subcategoria = '';
  let estado = false;

  for (const line of fmLines) {
    const m = line.match(/^([^:]+):(.*)$/);
    if (!m) continue;
    const key = normalizeYamlKey(m[1]);
    const val = unquoteYaml(m[2]);

    if (key === 'fecha') {
      fecha = val;
    } else if (key === 'categoria') {
      categoriaRaw = val;
    } else if (key === 'subcategoria') {
      subcategoria = val;
    } else if (key === 'estado') {
      estado = val.toLowerCase() === 'true';
    }
  }

  const dateMatch = fecha.match(/^(\d{4}-\d{2}-\d{2})/);
  const fechaDate = dateMatch ? dateMatch[1] : '';
  const categoriaLabel = cleanCategoryLabel(categoriaRaw);
  const isMuia = categoriaLabel.toLowerCase() === 'muia';
  const notesBody = extractNotesBody(afterFrontmatter);

  const doc = MarkdownDocument.parse(rawContent);
  const subtasks = doc.tasks().filter((t) => t.text.trim() !== '.');

  return {
    path,
    name: extractNameFromPath(path),
    sha,
    rawContent,
    fecha,
    fechaDate,
    categoriaRaw,
    categoriaLabel,
    isMuia,
    subcategoria,
    estado,
    notesBody,
    subtasks,
  };
}

export function updateBaseTaskFrontmatter(
  rawContent: string,
  patch: BaseTaskFrontmatterPatch
): string {
  const { hasFrontmatter, lineEnding, fmLines, afterFrontmatter } = splitFrontmatter(rawContent);

  const updates = new Map<string, { canonicalKey: string; formatted: string }>();
  if (patch.fecha !== undefined) {
    updates.set('fecha', {
      canonicalKey: 'Fecha',
      formatted: `Fecha:${formatYamlScalar(patch.fecha)}`,
    });
  }
  if (patch.categoria !== undefined) {
    updates.set('categoria', {
      canonicalKey: 'Categoría',
      formatted: `Categoría:${formatYamlScalar(patch.categoria)}`,
    });
  }
  if (patch.subcategoria !== undefined) {
    updates.set('subcategoria', {
      canonicalKey: 'Subcategoría',
      formatted: `Subcategoría:${formatYamlScalar(patch.subcategoria)}`,
    });
  }
  if (patch.estado !== undefined) {
    updates.set('estado', {
      canonicalKey: 'Estado',
      formatted: `Estado: ${patch.estado ? 'true' : 'false'}`,
    });
  }

  if (updates.size === 0) return rawContent;

  const applied = new Set<string>();
  const nextFmLines = fmLines.map((line) => {
    const m = line.match(/^([^:]+):(.*)$/);
    if (!m) return line;
    const norm = normalizeYamlKey(m[1]);
    const upd = updates.get(norm);
    if (!upd) return line;
    applied.add(norm);
    return upd.formatted;
  });

  for (const [norm, upd] of updates.entries()) {
    if (!applied.has(norm)) {
      nextFmLines.push(upd.formatted);
    }
  }

  if (!hasFrontmatter) {
    const hasTipo = nextFmLines.some((l) => /^Tipo:/i.test(l));
    if (!hasTipo) {
      nextFmLines.push('Tipo: "[[TAREAS.base]]"');
    }
  }

  const fmBlock = ['---', ...nextFmLines, '---'].join(lineEnding);
  if (afterFrontmatter.length === 0) {
    return `${fmBlock}${lineEnding}`;
  }
  return `${fmBlock}${lineEnding}${afterFrontmatter}`;
}

export function updateBaseTaskNotes(rawContent: string, newNotes: string): string {
  const { hasFrontmatter, lineEnding, fmLines, afterFrontmatter } = splitFrontmatter(rawContent);
  const fmPrefix = hasFrontmatter
    ? `---${lineEnding}${fmLines.join(lineEnding)}${lineEnding}---${lineEnding}`
    : '';

  const afterLines = afterFrontmatter.replace(/\r\n/g, '\n').split('\n');
  const subIdx = afterLines.findIndex((l) => /^#{1,6}\s+subtareas\s*$/i.test(l.trim()));
  const subtareasTail = subIdx >= 0 ? afterLines.slice(subIdx).join(lineEnding) : '';

  const trimmed = newNotes.replace(/\r\n/g, '\n').trim();
  let notesBlock: string;
  if (!trimmed) {
    notesBlock = `# Notas${lineEnding}`;
  } else if (trimmed.startsWith('#')) {
    notesBlock = `${trimmed.replace(/\n/g, lineEnding)}${lineEnding}`;
  } else {
    notesBlock = `# Notas${lineEnding}${lineEnding}${trimmed.replace(/\n/g, lineEnding)}${lineEnding}`;
  }

  if (subtareasTail) {
    return `${fmPrefix}${notesBlock}${lineEnding}${subtareasTail}`;
  }
  return `${fmPrefix}${notesBlock}${lineEnding}# Subtareas${lineEnding}`;
}

export function createBaseTaskContent(opts: {
  fecha?: string;
  categoria?: string;
  subcategoria?: string;
}): string {
  return [
    '---',
    `Fecha:${formatYamlScalar(opts.fecha || '')}`,
    `Categoría:${formatYamlScalar(opts.categoria || '')}`,
    `Subcategoría:${formatYamlScalar(opts.subcategoria || '')}`,
    'Estado: false',
    'Tipo: "[[TAREAS.base]]"',
    '---',
    '# Notas',
    '',
    '# Subtareas',
    '',
  ].join('\n');
}

function isoToUtcDays(iso: string): number | null {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Math.floor(ms / 86_400_000);
}

export function daysUntilDate(
  fechaDate: string,
  todayStr: string = todayIso()
): number | null {
  if (!fechaDate) return null;
  const target = isoToUtcDays(fechaDate);
  const today = isoToUtcDays(todayStr);
  if (target === null || today === null) return null;
  return target - today;
}

export function formatDateDMY(iso: string): string {
  const s = iso.trim();
  if (s.length >= 10 && s[4] === '-' && s[7] === '-') {
    return `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}`;
  }
  return s;
}

export function formatCountdown(
  fechaDate: string,
  todayStr: string = todayIso()
): CountdownBadge | null {
  const d = daysUntilDate(fechaDate, todayStr);
  if (d === null) return null;
  if (d < 0) return { label: `vencida ${Math.abs(d)}d`, tone: 'overdue' };
  if (d === 0) return { label: 'hoy', tone: 'overdue' };
  if (d <= 7) return { label: `en ${d}d`, tone: 'soon' };
  return { label: formatDateDMY(fechaDate), tone: 'future' };
}

export function isUpcomingWithin7Days(
  task: BaseTask,
  todayStr: string = todayIso()
): boolean {
  if (task.estado || !task.fechaDate) return false;
  const d = daysUntilDate(task.fechaDate, todayStr);
  return d !== null && d <= 7;
}

export function sortBaseTasks(tasks: BaseTask[]): BaseTask[] {
  return [...tasks].sort((a, b) => {
    const aHasDate = Boolean(a.fechaDate);
    const bHasDate = Boolean(b.fechaDate);
    if (aHasDate !== bHasDate) return aHasDate ? -1 : 1;
    if (aHasDate && bHasDate && a.fechaDate !== b.fechaDate) {
      return a.fechaDate.localeCompare(b.fechaDate);
    }
    const catCmp = a.categoriaLabel.localeCompare(b.categoriaLabel, 'es', {
      sensitivity: 'base',
    });
    if (catCmp !== 0) return catCmp;
    return a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
  });
}

const LINKED_SUBTASK_RE = /^\[\[([^\]|]+)(?:\|[^\]]+)?\]\]\s*(?:·|—|-|:)\s*(.+)$/;

export function formatLinkedSubtask(baseTaskName: string, subtaskText: string): string {
  return `[[${baseTaskName.trim()}]] · ${subtaskText.trim()}`;
}

export function parseLinkedSubtask(
  rawText: string
): { parentName: string; subtaskText: string } | null {
  const clean = rawText
    .replace(/\s+@(?:w:[^\s]+|m:[^\s]+|y:[^\s]+|every:[^\s]+|\d{4}-\d{2}-\d{2})/gi, '')
    .trim();
  const m = LINKED_SUBTASK_RE.exec(clean);
  if (!m) return null;
  const parentName = m[1].trim();
  const subtaskText = m[2].trim();
  if (!parentName || !subtaskText) return null;
  return { parentName, subtaskText };
}
