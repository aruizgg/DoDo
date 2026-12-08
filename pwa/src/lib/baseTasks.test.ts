import { describe, expect, it } from 'vitest';
import {
  createBaseTaskContent,
  daysUntilDate,
  formatCountdown,
  formatLinkedSubtask,
  isUpcomingWithin7Days,
  parseBaseTask,
  parseLinkedSubtask,
  sortBaseTasks,
  updateBaseTaskFrontmatter,
} from './baseTasks';

const SAMPLE_MUIA_NOTE = [
  '---',
  'Fecha: 2027-01-14T12:00:00',
  'Categoría: "[[MUIA.base]]"',
  'Subcategoría: Redes Neuronales',
  'Estado: false',
  'Tipo: "[[TAREAS.base]]"',
  'ExtraKey: keep-me',
  '---',
  '# Notas',
  '',
  'Entrega práctica final con tabla:',
  '',
  '| Modelo | Accuracy |',
  '| ------ | -------- |',
  '| CNN    | 94.2%    |',
  '| ViT    | 96.1%    |',
  '',
  'Ver [[Apuntes RN]] para detalles.',
  '',
  '# Subtareas',
  '',
  '- [x] Preparar dataset',
  '- [ ] Entrenar modelo',
  '- [ ] .',
  '',
].join('\n');

describe('parseBaseTask', () => {
  it('parses frontmatter, MUIA wikilink, notes table, and subtasks (filtering single-dot placeholder)', () => {
    const task = parseBaseTask('Archivos/Tareas/Práctica RN.md', 'sha123', SAMPLE_MUIA_NOTE);

    expect(task.path).toBe('Archivos/Tareas/Práctica RN.md');
    expect(task.name).toBe('Práctica RN');
    expect(task.sha).toBe('sha123');
    expect(task.fecha).toBe('2027-01-14T12:00:00');
    expect(task.fechaDate).toBe('2027-01-14');
    expect(task.categoriaRaw).toBe('[[MUIA.base]]');
    expect(task.categoriaLabel).toBe('MUIA');
    expect(task.isMuia).toBe(true);
    expect(task.subcategoria).toBe('Redes Neuronales');
    expect(task.estado).toBe(false);
    expect(task.notesBody).toContain('| CNN    | 94.2%    |');
    expect(task.notesBody).toContain('Ver [[Apuntes RN]] para detalles.');
    expect(task.notesBody).not.toContain('# Notas');
    expect(task.notesBody).not.toContain('# Subtareas');
    expect(task.subtasks).toHaveLength(2);
    expect(task.subtasks[0].text).toBe('Preparar dataset');
    expect(task.subtasks[0].done).toBe(true);
    expect(task.subtasks[1].text).toBe('Entrenar modelo');
    expect(task.subtasks[1].done).toBe(false);
  });

  it('handles plain category, empty notes, and completed Estado', () => {
    const raw = [
      '---',
      'Fecha: 2026-12-20',
      'Categoría: Coche',
      'Subcategoría: Taller',
      'Estado: true',
      'Tipo: "[[TAREAS.base]]"',
      '---',
      '# Notas',
      '',
      '# Subtareas',
      '',
      '- [ ] Lavaparabrisas',
      '',
    ].join('\n');

    const task = parseBaseTask('Archivos/Tareas/Arreglar Coche.md', 'sha456', raw);
    expect(task.categoriaRaw).toBe('Coche');
    expect(task.categoriaLabel).toBe('Coche');
    expect(task.isMuia).toBe(false);
    expect(task.fechaDate).toBe('2026-12-20');
    expect(task.estado).toBe(true);
    expect(task.notesBody).toBe('');
    expect(task.subtasks).toHaveLength(1);
    expect(task.subtasks[0].text).toBe('Lavaparabrisas');
  });
});

describe('updateBaseTaskFrontmatter', () => {
  it('losslessly toggles Estado while preserving Tipo, extra keys, tables, and Subtareas byte-for-byte', () => {
    const updated = updateBaseTaskFrontmatter(SAMPLE_MUIA_NOTE, { estado: true });

    expect(updated).toContain('Estado: true');
    expect(updated).toContain('Tipo: "[[TAREAS.base]]"');
    expect(updated).toContain('ExtraKey: keep-me');
    expect(updated).toContain('Categoría: "[[MUIA.base]]"');

    // Everything after closing --- must be identical byte-for-byte
    const origBody = SAMPLE_MUIA_NOTE.slice(SAMPLE_MUIA_NOTE.indexOf('# Notas'));
    const updatedBody = updated.slice(updated.indexOf('# Notas'));
    expect(updatedBody).toBe(origBody);
  });

  it('quotes wikilink categories and updates fecha/subcategoria cleanly', () => {
    const raw = createBaseTaskContent({
      fecha: '2026-12-10',
      categoria: 'Otros',
      subcategoria: '',
    });

    const updated = updateBaseTaskFrontmatter(raw, {
      fecha: '2026-12-15',
      categoria: '[[MUIA.base]]',
      subcategoria: 'Visión',
    });

    expect(updated).toContain('Fecha: 2026-12-15');
    expect(updated).toContain('Categoría: "[[MUIA.base]]"');
    expect(updated).toContain('Subcategoría: Visión');
    expect(updated).toContain('Estado: false');
    expect(updated).toContain('Tipo: "[[TAREAS.base]]"');

    const parsed = parseBaseTask('Archivos/Tareas/Test.md', 's', updated);
    expect(parsed.isMuia).toBe(true);
    expect(parsed.categoriaLabel).toBe('MUIA');
    expect(parsed.subcategoria).toBe('Visión');
    expect(parsed.fechaDate).toBe('2026-12-15');
  });

  it('preserves CRLF line endings', () => {
    const crlf = SAMPLE_MUIA_NOTE.replace(/\n/g, '\r\n');
    const updated = updateBaseTaskFrontmatter(crlf, { estado: true });
    expect(updated).toContain('Estado: true\r\n');
    expect(updated.slice(updated.indexOf('# Notas'))).toBe(crlf.slice(crlf.indexOf('# Notas')));
  });
});

describe('createBaseTaskContent', () => {
  it('generates the exact Obsidian Bases template', () => {
    const content = createBaseTaskContent({
      fecha: '2027-01-14',
      categoria: '[[MUIA.base]]',
      subcategoria: 'Redes Neuronales',
    });

    expect(content).toBe(
      [
        '---',
        'Fecha: 2027-01-14',
        'Categoría: "[[MUIA.base]]"',
        'Subcategoría: Redes Neuronales',
        'Estado: false',
        'Tipo: "[[TAREAS.base]]"',
        '---',
        '# Notas',
        '',
        '# Subtareas',
        '',
      ].join('\n')
    );
  });
});

describe('countdown & upcoming math', () => {
  const today = '2026-12-04';

  it('computes daysUntilDate accurately', () => {
    expect(daysUntilDate('2026-12-02', today)).toBe(-2);
    expect(daysUntilDate('2026-12-04', today)).toBe(0);
    expect(daysUntilDate('2026-12-11', today)).toBe(7);
    expect(daysUntilDate('', today)).toBeNull();
  });

  it('formats countdown badges with correct labels and tones', () => {
    expect(formatCountdown('2026-12-02', today)).toEqual({
      label: 'vencida 2d',
      tone: 'overdue',
    });
    expect(formatCountdown('2026-12-04', today)).toEqual({
      label: 'hoy',
      tone: 'overdue',
    });
    expect(formatCountdown('2026-12-07', today)).toEqual({
      label: 'en 3d',
      tone: 'soon',
    });
    expect(formatCountdown('2026-12-11', today)).toEqual({
      label: 'en 7d',
      tone: 'soon',
    });
    expect(formatCountdown('2026-12-12', today)).toEqual({
      label: '12-12-2026',
      tone: 'future',
    });
    expect(formatCountdown('', today)).toBeNull();
  });

  it('detects upcoming within 7 days correctly', () => {
    const make = (fecha: string, estado = false) =>
      parseBaseTask(
        'Archivos/Tareas/T.md',
        's',
        updateBaseTaskFrontmatter(createBaseTaskContent({ fecha }), { estado })
      );

    expect(isUpcomingWithin7Days(make('2026-12-01'), today)).toBe(true); // overdue
    expect(isUpcomingWithin7Days(make('2026-12-04'), today)).toBe(true); // today
    expect(isUpcomingWithin7Days(make('2026-12-11'), today)).toBe(true); // +7d
    expect(isUpcomingWithin7Days(make('2026-12-12'), today)).toBe(false); // +8d
    expect(isUpcomingWithin7Days(make('2026-12-05', true), today)).toBe(false); // completed
    expect(isUpcomingWithin7Days(make(''), today)).toBe(false); // undated
  });
});

describe('sortBaseTasks', () => {
  it('sorts dated before undated, then fechaDate ASC, categoriaLabel ASC, name ASC', () => {
    const mk = (name: string, fecha: string, categoria: string) =>
      parseBaseTask(
        `Archivos/Tareas/${name}.md`,
        's',
        createBaseTaskContent({ fecha, categoria })
      );

    const tasks = [
      mk('Sin Fecha B', '', 'Coche'),
      mk('Sin Fecha A', '', 'Coche'),
      mk('Tarde', '2027-02-01', 'Otros'),
      mk('Misma Fecha B', '2026-12-10', '[[MUIA.base]]'),
      mk('Misma Fecha A', '2026-12-10', 'Coche'),
      mk('Misma Fecha C', '2026-12-10', '[[MUIA.base]]'),
    ];

    const sorted = sortBaseTasks(tasks);
    expect(sorted.map((t) => t.name)).toEqual([
      'Misma Fecha A',
      'Misma Fecha B',
      'Misma Fecha C',
      'Tarde',
      'Sin Fecha A',
      'Sin Fecha B',
    ]);
  });
});

describe('linked subtasks', () => {
  it('formats and parses linked BaseTask subtasks cleanly', () => {
    const formatted = formatLinkedSubtask('Presentación Metaheurística 3', 'Hacer diapositivas');
    expect(formatted).toBe('[[Presentación Metaheurística 3]] · Hacer diapositivas');
    expect(parseLinkedSubtask(formatted)).toEqual({
      parentName: 'Presentación Metaheurística 3',
      subtaskText: 'Hacer diapositivas',
    });
    expect(parseLinkedSubtask('[[Presentación Metaheurística 3]]')).toBeNull();
  });
});
