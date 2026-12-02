import { describe, expect, it } from 'vitest';
import { MarkdownDocument, taskToRef } from './markdown';

describe('MarkdownDocument lossless parser & conflict-free merge', () => {
  it('preserves frontmatter, callouts, subtasks, code blocks, and Obsidian Tasks emojis', () => {
    const src = [
      '---',
      'tags: [todo]',
      '---',
      '',
      '# ToDo',
      '',
      '> [!tip] Recordatorio',
      '',
      '## Hoy',
      '- [ ] Revisar PR #dev 📅 2026-12-03',
      '  - [ ] Comprobar tests',
      '- [x] Café ✅ 2026-12-02',
      '',
      '```md',
      '- [ ] No es tarea real',
      '```',
      '',
    ].join('\n');

    const doc = MarkdownDocument.parse(src);
    expect(doc.serialize()).toBe(src);
    expect(doc.tasks()).toHaveLength(3);
  });

  it('merges concurrent mobile + laptop edits without conflicts', () => {
    const base = '## Hoy\n- [ ] Tarea A\n- [ ] Tarea B\n\n## Compras\n- [ ] Leche\n';
    const remote = '## Hoy\n- [x] Tarea A\n- [ ] Tarea B\n\n## Compras\n- [ ] Leche\n- [ ] Pan\n';

    const baseTasks = MarkdownDocument.parse(base).tasks();
    const mobileOps = [
      { kind: 'toggle' as const, target: taskToRef(baseTasks[1]), done: true },
      { kind: 'add' as const, target: { section: 'Hoy', text: '', occurrence: 0 }, newText: 'Tarea C' },
    ];

    const merged = MarkdownDocument.parse(remote);
    merged.applyOps(mobileOps);

    expect(merged.serialize()).toBe(
      '## Hoy\n- [x] Tarea A\n- [x] Tarea B\n- [ ] Tarea C\n\n## Compras\n- [ ] Leche\n- [ ] Pan\n'
    );
  });
});
