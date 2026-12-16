import { describe, expect, it } from 'vitest';
import { memeSlots } from './memes.js';

describe('memeSlots', () => {
  it('разные герои, животное не больше одного раза, сезонные темы', () => {
    for (let i = 0; i < 50; i++) {
      const s = memeSlots('ru', 9, undefined, [], new Date('2026-12-16'));
      expect(new Set(s.map((x) => x.cast)).size).toBe(9);
      expect(s.filter((x) => x.cast === 'an animal').length).toBeLessThanOrEqual(1);
      expect(s.some((x) => /Новому году|подарки|корпоратив|отчёты|обещания|сессия/.test(x.theme))).toBe(true);
    }
  });
  it('тема пользователя — во всех ячейках', () => {
    expect(memeSlots('en', 4, 'cats', []).every((x) => x.theme === 'cats')).toBe(true);
  });
});
