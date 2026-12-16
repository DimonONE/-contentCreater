import { describe, expect, it } from 'vitest';
import { dueDay } from './daily-memes.js';

const s = { dailyCount: 6, time: '08:00', timezone: 'Europe/Prague' };

describe('dueDay', () => {
  it('ждёт заданного местного времени', () => {
    expect(dueDay(s, null, new Date('2026-12-08T06:59:00Z'))).toBeNull();
    expect(dueDay(s, null, new Date('2026-12-08T07:00:00Z'))).toBe('2026-12-08');
  });
  it('один раз в день', () => {
    expect(dueDay(s, '2026-12-08', new Date('2026-12-08T20:00:00Z'))).toBeNull();
    expect(dueDay(s, '2026-12-08', new Date('2026-12-09T07:30:00Z'))).toBe('2026-12-09');
  });
  it('выключено при нуле', () => expect(dueDay({ ...s, dailyCount: 0 }, null, new Date())).toBeNull());
});
