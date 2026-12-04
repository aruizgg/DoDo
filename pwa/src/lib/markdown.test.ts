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

  it('supports adding subtasks under a parent and indent/outdent ops', () => {
    const src = '## Hoy\n- [ ] Suples\n  - [ ] Mañana\n- [ ] Otra\n';
    const doc = MarkdownDocument.parse(src);
    const tasks = doc.tasks();

    doc.applyOps([
      {
        kind: 'add',
        target: { section: 'Hoy', text: '', occurrence: 0 },
        after: taskToRef(tasks[0]),
        newText: 'Noche',
      },
      { kind: 'indent', target: taskToRef(tasks[2]) },
      { kind: 'outdent', target: taskToRef(tasks[1]) },
    ]);

    expect(doc.serialize()).toBe(
      '## Hoy\n- [ ] Suples\n- [ ] Mañana\n  - [ ] Noche\n  - [ ] Otra\n'
    );
  });

  it('deletes a parent task together with all its nested subtasks', () => {
    const src = '## Hoy\n- [ ] Suples\n  - [ ] Mañana\n    - [ ] Vitamina D\n  - [ ] Noche\n- [ ] Queda\n';
    const doc = MarkdownDocument.parse(src);
    const tasks = doc.tasks();
    doc.applyOps([{ kind: 'delete', target: taskToRef(tasks[0]) }]);
    expect(doc.serialize()).toBe('## Hoy\n- [ ] Queda\n');
  });

  it('auto-completes parent when all subtasks are done and unchecks when one is unchecked', () => {
    const src = [
      '## Hoy',
      '- [ ] Lanzar release',
      '  - [ ] Build',
      '    - [ ] Tests',
      '  - [ ] Deploy',
      '',
    ].join('\n');

    const doc = MarkdownDocument.parse(src);
    const tasks = doc.tasks();
    // tasks: 0=Lanzar release, 1=Build, 2=Tests, 3=Deploy

    // Complete deepest child -> auto-completes Build, but Lanzar release stays open (Deploy is open)
    doc.applyOps([{ kind: 'toggle', target: taskToRef(tasks[2]), done: true }]);
    expect(doc.serialize()).toBe(
      [
        '## Hoy',
        '- [ ] Lanzar release',
        '  - [x] Build',
        '    - [x] Tests',
        '  - [ ] Deploy',
        '',
      ].join('\n')
    );

    // Complete Deploy -> auto-completes Lanzar release
    doc.applyOps([{ kind: 'toggle', target: taskToRef(tasks[3]), done: true }]);
    expect(doc.serialize()).toBe(
      [
        '## Hoy',
        '- [x] Lanzar release',
        '  - [x] Build',
        '    - [x] Tests',
        '  - [x] Deploy',
        '',
      ].join('\n')
    );

    // Uncheck Tests -> auto-unchecks both Build and Lanzar release
    doc.applyOps([{ kind: 'toggle', target: taskToRef(tasks[2]), done: false }]);
    expect(doc.serialize()).toBe(
      [
        '## Hoy',
        '- [ ] Lanzar release',
        '  - [ ] Build',
        '    - [ ] Tests',
        '  - [x] Deploy',
        '',
      ].join('\n')
    );
  });

  it('reorders task blocks up and down keeping subtasks attached to their parent', () => {
    const src = [
      '## Hoy',
      '- [ ] Padre A',
      '  - [ ] Hijo A1',
      '  - [ ] Hijo A2',
      '- [ ] Padre B',
      '  - [ ] Hijo B1',
      '',
    ].join('\n');

    const doc = MarkdownDocument.parse(src);
    const tasks = doc.tasks();

    // Move Padre B up -> whole Padre B + Hijo B1 block moves above Padre A + Hijo A1/A2
    doc.applyOps([{ kind: 'move_order', target: taskToRef(tasks[3]), direction: 'up' }]);
    expect(doc.serialize()).toBe(
      [
        '## Hoy',
        '- [ ] Padre B',
        '  - [ ] Hijo B1',
        '- [ ] Padre A',
        '  - [ ] Hijo A1',
        '  - [ ] Hijo A2',
        '',
      ].join('\n')
    );

    // Move Padre B back down -> original order restored
    const afterUp = doc.tasks();
    doc.applyOps([{ kind: 'move_order', target: taskToRef(afterUp[0]), direction: 'down' }]);
    expect(doc.serialize()).toBe(src);
  });

  it('moves a parent+subtasks block between Hoy and Próximamente (creating heading if needed)', () => {
    const srcWithoutHeading = [
      '## Hoy',
      '- [ ] Proyecto X',
      '  - [ ] Paso 1',
      '  - [ ] Paso 2',
      '- [ ] Llamar médico',
      '',
    ].join('\n');

    const doc1 = MarkdownDocument.parse(srcWithoutHeading);
    const tasks1 = doc1.tasks();

    // Move to Próximamente when heading doesn't exist yet
    doc1.applyOps([
      { kind: 'move_section', target: taskToRef(tasks1[0]), newSection: 'Próximamente' },
    ]);
    expect(doc1.serialize()).toBe(
      [
        '## Hoy',
        '- [ ] Llamar médico',
        '',
        '## Próximamente',
        '- [ ] Proyecto X',
        '  - [ ] Paso 1',
        '  - [ ] Paso 2',
        '',
      ].join('\n')
    );

    // Move back to Hoy when heading exists
    const movedTasks = doc1.tasks();
    const proyectoX = movedTasks.find((t) => t.text === 'Proyecto X')!;
    doc1.applyOps([{ kind: 'move_section', target: taskToRef(proyectoX), newSection: 'Hoy' }]);
    expect(doc1.serialize()).toBe(
      [
        '## Hoy',
        '- [ ] Llamar médico',
        '- [ ] Proyecto X',
        '  - [ ] Paso 1',
        '  - [ ] Paso 2',
        '',
        '## Próximamente',
        '',
      ].join('\n')
    );

    // Move to Próximamente when heading already exists with another task
    const srcWithHeading = [
      '## Hoy',
      '- [ ] Comprar café',
      '  - [ ] En grano',
      '- [ ] Leer libro',
      '',
      '## Próximamente',
      '- [ ] Viaje verano',
      '',
    ].join('\n');

    const doc2 = MarkdownDocument.parse(srcWithHeading);
    const tasks2 = doc2.tasks();
    doc2.applyOps([
      { kind: 'move_section', target: taskToRef(tasks2[0]), newSection: 'Próximamente' },
    ]);
    expect(doc2.serialize()).toBe(
      [
        '## Hoy',
        '- [ ] Leer libro',
        '',
        '## Próximamente',
        '- [ ] Viaje verano',
        '- [ ] Comprar café',
        '  - [ ] En grano',
        '',
      ].join('\n')
    );
  });
});
