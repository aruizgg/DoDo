import { describe, expect, it } from 'vitest';
import {
  buildCompactRecurringTask,
  computeNextDueDate,
  deriveSiblingPath,
  formatRecurrenceBadge,
  getLastResetDate,
  rescheduleTaskText,
  resetRoutinesContent,
  revertTaskDueToToday,
} from './recurrence';

describe('Compact & Legacy Recurrence Engine', () => {
  it('handles multi-day weekly rules (@w:mon,thu)', () => {
    // 2026-12-02 is Wednesday -> next is Thursday 2026-12-03
    expect(computeNextDueDate('@w:mon,thu', undefined, '2026-12-02')).toBe('2026-12-03');
    // On Thursday 2026-12-03 -> next is Monday 2026-12-07
    expect(computeNextDueDate('@w:mon,thu', undefined, '2026-12-03')).toBe('2026-12-07');
    expect(formatRecurrenceBadge('@w:mon,thu')).toBe('Lun, Jue');
  });

  it('handles exact day of month (@m:15) and last day of month (@m:last)', () => {
    expect(computeNextDueDate('@m:15', undefined, '2026-12-02')).toBe('2026-12-15');
    expect(computeNextDueDate('@m:15', undefined, '2026-12-15')).toBe('2027-01-15');
    expect(computeNextDueDate('@m:last', undefined, '2027-02-01')).toBe('2027-02-28');
    expect(formatRecurrenceBadge('@m:last')).toBe('fin de mes');
  });

  it('handles interval rules (@every:14d) and builds compact task strings', () => {
    expect(computeNextDueDate('@every:14d', undefined, '2026-12-02')).toBe('2026-12-16');
    expect(buildCompactRecurringTask('Finanzas semanales', 'w:mon', '2026-12-02')).toBe(
      'Finanzas semanales @w:mon @2026-12-07'
    );
  });

  it('reschedules both compact and legacy recurring tasks cleanly', () => {
    const compact = rescheduleTaskText('Finanzas semanales @w:mon @2026-12-02', '2026-12-02');
    expect(compact.nextText).toBe('Finanzas semanales @w:mon @2026-12-07');

    const legacy = rescheduleTaskText(
      '**Finanzas semanales** 🔁 every week on Monday when done 📅 2026-11-23',
      '2026-12-02'
    );
    expect(legacy.nextDue).toBe('2026-12-07');
    expect(legacy.nextText).toBe('**Finanzas semanales** 🔁 every week on Monday when done 📅 2026-12-07');
  });

  it('resets routines and derives sibling paths', () => {
    const src = '---\nlast_reset: 2026-12-01\n---\n\n- [x] Pesarse ✅ 2026-12-01\n- [ ] Ducharse\n';
    const { resetContent, completedNames, totalCount } = resetRoutinesContent(src, '2026-12-02');
    expect(totalCount).toBe(2);
    expect(completedNames).toEqual(['Pesarse']);
    expect(getLastResetDate(resetContent)).toBe('2026-12-02');
    expect(deriveSiblingPath('00_System/_ToDo.md', '_Recurrentes.md')).toBe(
      '00_System/_Recurrentes.md'
    );
  });

  it('reverts recurring task due date back to today across compact, legacy, and dateless formats', () => {
    expect(revertTaskDueToToday('Finanzas semanales @w:mon @2026-12-07', '2026-12-02')).toBe(
      'Finanzas semanales @w:mon @2026-12-02'
    );
    expect(
      revertTaskDueToToday(
        '**Finanzas semanales** 🔁 every week on Monday 📅 2026-12-07',
        '2026-12-02'
      )
    ).toBe('**Finanzas semanales** 🔁 every week on Monday 📅 2026-12-02');
    expect(revertTaskDueToToday('Revisar backups @every:14d', '2026-12-02')).toBe(
      'Revisar backups @every:14d @2026-12-02'
    );
  });
});
