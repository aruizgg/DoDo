export type LineKind = 'other' | 'heading' | 'task';

export interface DocLine {
  raw: string;
  kind: LineKind;
  headingLevel?: number;
  headingText?: string;
  indent?: string;
  bullet?: string;
  done?: boolean;
  checkChar?: string;
  text?: string;
  section?: string;
  occurrence?: number;
}

export interface TaskRef {
  section: string;
  text: string;
  occurrence: number;
}

export type OpKind = 'toggle' | 'edit' | 'delete' | 'add' | 'indent' | 'outdent';

export interface TaskOp {
  kind: OpKind;
  target: TaskRef;
  after?: TaskRef;
  done?: boolean;
  newText?: string;
  indent?: string;
}

export interface TaskItem {
  lineIndex: number;
  section: string;
  indent: string;
  done: boolean;
  text: string;
  occurrence: number;
}

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*$/;
const TASK_RE = /^([ \t]*)([-*+])\s+\[([ xX])\]\s?(.*)$/;

function normalizeKey(s: string): string {
  return s.trim().toLowerCase();
}

function formatTaskLine(line: DocLine): string {
  const check = line.done ? (line.checkChar === 'X' ? 'X' : 'x') : ' ';
  const bullet = line.bullet || '-';
  const indent = line.indent || '';
  const text = line.text || '';
  return text === '' ? `${indent}${bullet} [${check}]` : `${indent}${bullet} [${check}] ${text}`;
}

export class MarkdownDocument {
  lines: DocLine[];
  lineEnding: string;
  trailingNewline: boolean;

  constructor(lines: DocLine[], lineEnding: string, trailingNewline: boolean) {
    this.lines = lines;
    this.lineEnding = lineEnding;
    this.trailingNewline = trailingNewline;
    this.reindex();
  }

  static parse(content: string): MarkdownDocument {
    const lineEnding = content.includes('\r\n') ? '\r\n' : '\n';
    let normalized = content.replace(/\r\n/g, '\n');
    const trailingNewline = normalized.endsWith('\n');
    if (trailingNewline) {
      normalized = normalized.slice(0, -1);
    }

    const rawLines = normalized === '' && !trailingNewline ? [] : normalized.split('\n');
    const lines: DocLine[] = [];

    let inFrontmatter = false;
    let inCodeBlock = false;

    for (let i = 0; i < rawLines.length; i++) {
      const raw = rawLines[i];
      if (i === 0 && raw.trim() === '---') {
        inFrontmatter = true;
        lines.push({ raw, kind: 'other' });
        continue;
      }
      if (inFrontmatter) {
        lines.push({ raw, kind: 'other' });
        if (raw.trim() === '---') {
          inFrontmatter = false;
        }
        continue;
      }

      const trimmed = raw.trim();
      if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
        inCodeBlock = !inCodeBlock;
        lines.push({ raw, kind: 'other' });
        continue;
      }
      if (inCodeBlock) {
        lines.push({ raw, kind: 'other' });
        continue;
      }

      const hm = raw.match(HEADING_RE);
      if (hm) {
        lines.push({
          raw,
          kind: 'heading',
          headingLevel: hm[1].length,
          headingText: hm[2].trim(),
        });
        continue;
      }

      const tm = raw.match(TASK_RE);
      if (tm) {
        const done = tm[3] === 'x' || tm[3] === 'X';
        lines.push({
          raw,
          kind: 'task',
          indent: tm[1],
          bullet: tm[2],
          done,
          checkChar: tm[3],
          text: tm[4],
        });
        continue;
      }

      lines.push({ raw, kind: 'other' });
    }

    return new MarkdownDocument(lines, lineEnding, trailingNewline);
  }

  private reindex(): void {
    let currentSection = '';
    const counts = new Map<string, number>();

    for (const line of this.lines) {
      if (line.kind === 'heading') {
        currentSection = line.headingText || '';
      } else if (line.kind === 'task') {
        line.section = currentSection;
        const key = `${normalizeKey(currentSection)}\0${normalizeKey(line.text || '')}`;
        const occ = counts.get(key) ?? 0;
        line.occurrence = occ;
        counts.set(key, occ + 1);
      }
    }
  }

  tasks(): TaskItem[] {
    const result: TaskItem[] = [];
    for (let i = 0; i < this.lines.length; i++) {
      const l = this.lines[i];
      if (l.kind === 'task') {
        result.push({
          lineIndex: i,
          section: l.section || '',
          indent: l.indent || '',
          done: Boolean(l.done),
          text: l.text || '',
          occurrence: l.occurrence ?? 0,
        });
      }
    }
    return result;
  }

  sections(): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const l of this.lines) {
      if (l.kind === 'heading' && l.headingText && !seen.has(l.headingText)) {
        seen.add(l.headingText);
        result.push(l.headingText);
      }
    }
    return result;
  }

  private findTaskIndex(ref: TaskRef): number {
    const targetSec = normalizeKey(ref.section);
    const targetTxt = normalizeKey(ref.text);

    for (let i = 0; i < this.lines.length; i++) {
      const l = this.lines[i];
      if (
        l.kind === 'task' &&
        normalizeKey(l.section || '') === targetSec &&
        normalizeKey(l.text || '') === targetTxt &&
        (l.occurrence ?? 0) === ref.occurrence
      ) {
        return i;
      }
    }

    for (let i = 0; i < this.lines.length; i++) {
      const l = this.lines[i];
      if (
        l.kind === 'task' &&
        normalizeKey(l.section || '') === targetSec &&
        normalizeKey(l.text || '') === targetTxt
      ) {
        return i;
      }
    }

    for (let i = 0; i < this.lines.length; i++) {
      const l = this.lines[i];
      if (l.kind === 'task' && normalizeKey(l.text || '') === targetTxt) {
        return i;
      }
    }

    return -1;
  }

  private findInsertIndex(section: string): number {
    if (!section.trim()) {
      let lastRootTask = -1;
      let firstHeading = -1;
      for (let i = 0; i < this.lines.length; i++) {
        if (this.lines[i].kind === 'heading') {
          firstHeading = i;
          break;
        }
        if (this.lines[i].kind === 'task') {
          lastRootTask = i;
        }
      }
      if (lastRootTask >= 0) return lastRootTask + 1;
      if (firstHeading >= 0) return firstHeading;
      return this.lines.length;
    }

    const targetSec = normalizeKey(section);
    let headingIdx = -1;
    let lastTaskInSection = -1;

    for (let i = 0; i < this.lines.length; i++) {
      const l = this.lines[i];
      if (l.kind === 'heading') {
        if (headingIdx === -1) {
          if (normalizeKey(l.headingText || '') === targetSec) {
            headingIdx = i;
          }
        } else {
          break;
        }
      } else if (headingIdx !== -1 && l.kind === 'task') {
        lastTaskInSection = i;
      }
    }

    if (lastTaskInSection >= 0) return lastTaskInSection + 1;
    if (headingIdx >= 0) return headingIdx + 1;
    return this.lines.length;
  }

  private findInsertIndexAfter(parentIdx: number): number {
    const parentIndent = (this.lines[parentIdx].indent || '').replace(/\t/g, '  ').length;
    let insertAt = parentIdx + 1;
    while (insertAt < this.lines.length) {
      const l = this.lines[insertAt];
      if (l.kind !== 'task') break;
      const ind = (l.indent || '').replace(/\t/g, '  ').length;
      if (ind <= parentIndent) break;
      insertAt++;
    }
    return insertAt;
  }

  applyOps(ops: TaskOp[]): void {
    for (const op of ops) {
      if (op.kind === 'toggle') {
        const idx = this.findTaskIndex(op.target);
        if (idx >= 0) {
          const line = this.lines[idx];
          line.done = Boolean(op.done);
          line.checkChar = line.done ? (line.checkChar === 'X' ? 'X' : 'x') : ' ';
          line.raw = formatTaskLine(line);
        }
      } else if (op.kind === 'edit') {
        const idx = this.findTaskIndex(op.target);
        if (idx >= 0) {
          const line = this.lines[idx];
          line.text = (op.newText || '').trim();
          line.raw = formatTaskLine(line);
          this.reindex();
        }
      } else if (op.kind === 'indent') {
        const idx = this.findTaskIndex(op.target);
        if (idx >= 0) {
          const line = this.lines[idx];
          const cur = line.indent || '';
          if (cur.replace(/\t/g, '  ').length < 6) {
            line.indent = cur + '  ';
            line.raw = formatTaskLine(line);
          }
        }
      } else if (op.kind === 'outdent') {
        const idx = this.findTaskIndex(op.target);
        if (idx >= 0) {
          const line = this.lines[idx];
          const cur = line.indent || '';
          if (cur.startsWith('\t')) {
            line.indent = cur.slice(1);
          } else if (cur.startsWith('  ')) {
            line.indent = cur.slice(2);
          } else if (cur.startsWith(' ')) {
            line.indent = cur.slice(1);
          }
          line.raw = formatTaskLine(line);
        }
      } else if (op.kind === 'delete') {
        const idx = this.findTaskIndex(op.target);
        if (idx >= 0) {
          this.lines.splice(idx, 1);
          this.reindex();
        }
      } else if (op.kind === 'add') {
        let indent = op.indent || '';
        let insertAt = this.findInsertIndex(op.target.section);
        if (op.after) {
          const parentIdx = this.findTaskIndex(op.after);
          if (parentIdx >= 0) {
            insertAt = this.findInsertIndexAfter(parentIdx);
            if (!indent) {
              indent = (this.lines[parentIdx].indent || '') + '  ';
            }
          }
        }
        const newLine: DocLine = {
          raw: '',
          kind: 'task',
          indent,
          bullet: '-',
          done: Boolean(op.done),
          checkChar: op.done ? 'x' : ' ',
          text: (op.newText || '').trim(),
        };
        newLine.raw = formatTaskLine(newLine);
        this.lines.splice(insertAt, 0, newLine);
        this.reindex();
      }
    }
  }

  serialize(): string {
    const joined = this.lines.map((l) => l.raw).join(this.lineEnding);
    if (this.lines.length > 0 && this.trailingNewline) {
      return joined + this.lineEnding;
    }
    return joined;
  }
}

export function taskToRef(t: TaskItem): TaskRef {
  return {
    section: t.section,
    text: t.text,
    occurrence: t.occurrence,
  };
}
