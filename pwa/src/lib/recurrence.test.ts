import { describe, expect, it } from 'vitest';
import {
  computeNextDueDate,
  deriveSiblingPath,
  getLastResetDate,
  rescheduleTaskText,
  resetRoutinesContent,
} from './recurrence';

describe('Recurrence & Daily Routine Reset Engine', () => {
  it('computes next Monday when done from a Wednesday', () => {
    // 2026-12-02 is a Wednesday
    const next = computeNextDueDate('every week on Monday when done', '2026-11-23', '2026-12-02');
    expect(next).toBe('2026-12-07');
  });

  it('computes next month cleanly', () => {
    const next = computeNextDueDate('every month', undefined, '2026-12-02');
    expect(next).toBe('2027-01-02');
  });

  it('reschedules task text preserving bold and recurrence while updating due date', () => {
    const { nextText, nextDue } = rescheduleTaskText(
      '**Finanzas semanales** 🔁 every week on Monday when done 📅 2026-11-23',
      '2026-12-02'
    );
    expect(nextDue).toBe('2026-12-07');
    expect(nextText).toBe('**Finanzas semanales** 🔁 every week on Monday when done 📅 2026-12-07');
  });

  it('resets routines cleanly and extracts completed summary', () => {
    const src = [
      '---',
      'last_reset: 2026-12-01',
      '---',
      '',
      '## Mañana',
      '- [x] Pesarse ✅ 2026-12-01',
      '- [ ] Ducharse',
      '',
    ].join('\n');

    const { resetContent, completedNames, totalCount, prevDate } = resetRoutinesContent(
      src,
      '2026-12-02'
    );
    expect(prevDate).toBe('2026-12-01');
    expect(totalCount).toBe(2);
    expect(completedNames).toEqual(['Pesarse']);
    expect(getLastResetDate(resetContent)).toBe('2026-12-02');
    expect(resetContent).toContain('- [ ] Pesarse');
    expect(resetContent).not.toContain('✅');
  });

  it('derives sibling paths in nested folders or vault root', () => {
    expect(deriveSiblingPath('_ToDo.md', '_Rutinas.md')).toBe('_Rutinas.md');
    expect(deriveSiblingPath('00_System/_ToDo.md', '_Recurrentes.md')).toBe(
      '00_System/_Recurrentes.md'
    );
  });
});
