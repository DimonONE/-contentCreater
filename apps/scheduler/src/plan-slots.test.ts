import { describe, expect, it } from 'vitest';
import { DateTime } from 'luxon';
import { planSlot, planSlots } from './plan-slots.js';

const windows = {
  mon: ['09:00', '13:00', '19:00'],
  tue: ['09:00', '13:00', '19:00'],
  wed: ['09:00', '13:00', '19:00'],
  thu: ['09:00', '13:00', '19:00'],
  fri: ['09:00', '13:00', '19:00'],
  sat: ['09:00', '13:00', '19:00'],
  sun: ['09:00', '13:00', '19:00'],
};

const base = {
  windows,
  maxPostsPerDay: 3,
  minIntervalMinutes: 120,
  jitterMinutes: 0, // без сдвига для детерминизма
  maxClipsPerSourcePerDay: 2,
  existing: [],
  jitterFactor: 0,
};

describe('planSlot', () => {
  it('выбирает ближайшее окно в часовом поясе аккаунта', () => {
    const now = new Date('2026-06-01T05:00:00Z'); // Mon, 09:00 МСК = 06:00 UTC
    const slot = planSlot({ ...base, now, timezone: 'Europe/Moscow', sourceId: 's1' });
    expect(slot).not.toBeNull();
    const z = DateTime.fromJSDate(slot!, { zone: 'Europe/Moscow' });
    expect(z.hour).toBe(9);
    expect(z.minute).toBe(0);
  });

  it('соблюдает мин. интервал между постами', () => {
    const now = new Date('2026-06-01T05:00:00Z');
    // Уже есть пост в 09:00 МСК → следующий не ближе чем через 120 мин → 13:00.
    const existing = [{ scheduledAt: DateTime.fromISO('2026-06-01T09:00', { zone: 'Europe/Moscow' }).toJSDate(), sourceId: 'x' }];
    const slot = planSlot({ ...base, now, timezone: 'Europe/Moscow', sourceId: 's1', existing });
    const z = DateTime.fromJSDate(slot!, { zone: 'Europe/Moscow' });
    expect(z.hour).toBe(13);
  });

  it('соблюдает лимит постов в сутки — переносит на следующий день', () => {
    const now = new Date('2026-06-01T05:00:00Z');
    const day = '2026-06-01';
    const existing = ['09:00', '13:00', '19:00'].map((t) => ({
      scheduledAt: DateTime.fromISO(`${day}T${t}`, { zone: 'Europe/Moscow' }).toJSDate(),
      sourceId: 'x',
    }));
    const slot = planSlot({ ...base, now, timezone: 'Europe/Moscow', sourceId: 's1', existing });
    const z = DateTime.fromJSDate(slot!, { zone: 'Europe/Moscow' });
    expect(z.day).toBe(2); // следующий день
  });

  it('ограничивает число клипов из одного источника в день', () => {
    const now = new Date('2026-06-01T05:00:00Z');
    const day = '2026-06-01';
    const existing = ['09:00', '13:00'].map((t) => ({
      scheduledAt: DateTime.fromISO(`${day}T${t}`, { zone: 'Europe/Moscow' }).toJSDate(),
      sourceId: 's1',
    }));
    // maxClipsPerSourcePerDay=2 уже достигнут для s1 → перенос на след. день.
    const slot = planSlot({ ...base, now, timezone: 'Europe/Moscow', sourceId: 's1', existing });
    const z = DateTime.fromJSDate(slot!, { zone: 'Europe/Moscow' });
    expect(z.day).toBe(2);
  });

  it('DST: весенний переход (США, 2026-03-08) — 09:00 локально остаётся 09:00', () => {
    // В America/New_York переход 2026-03-08 02:00→03:00. Окно 09:00 после перехода.
    const now = new Date('2026-03-08T06:00:00Z'); // до 09:00 NY
    const slot = planSlot({ ...base, now, timezone: 'America/New_York', sourceId: 's1' });
    const z = DateTime.fromJSDate(slot!, { zone: 'America/New_York' });
    expect(z.hour).toBe(9);
    expect(z.minute).toBe(0);
    // После DST смещение -04:00 → 09:00 NY = 13:00 UTC.
    expect(DateTime.fromJSDate(slot!, { zone: 'utc' }).hour).toBe(13);
  });

  it('DST: осенний переход (США, 2026-11-01) — корректное UTC-смещение', () => {
    const now = new Date('2026-11-01T06:00:00Z');
    const slot = planSlot({ ...base, now, timezone: 'America/New_York', sourceId: 's1' });
    const z = DateTime.fromJSDate(slot!, { zone: 'America/New_York' });
    expect(z.hour).toBe(9);
    // После перехода смещение -05:00 → 09:00 NY = 14:00 UTC.
    expect(DateTime.fromJSDate(slot!, { zone: 'utc' }).hour).toBe(14);
  });

  it('planSlots распределяет несколько клипов без коллизий интервала', () => {
    const now = new Date('2026-06-01T05:00:00Z');
    const slots = planSlots({
      ...base,
      now,
      timezone: 'Europe/Moscow',
      requests: [{ sourceId: 'a' }, { sourceId: 'b' }, { sourceId: 'c' }],
    });
    expect(slots.every((s) => s !== null)).toBe(true);
    const sorted = slots.map((s) => s!.getTime()).sort((x, y) => x - y);
    for (let i = 1; i < sorted.length; i += 1) {
      expect((sorted[i]! - sorted[i - 1]!) / 60000).toBeGreaterThanOrEqual(120);
    }
  });
});
