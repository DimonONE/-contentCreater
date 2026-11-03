/**
 * Автопланировщик слотов (ТЗ 7.2) — ЧИСТАЯ функция, покрыта юнит-тестами,
 * включая переход на летнее/зимнее время.
 *
 * Правила: окна публикации по дням недели в часовом поясе аккаунта,
 * макс. постов в сутки, мин. интервал между постами, случайный сдвиг ±N минут,
 * не более K клипов из одного источника в день.
 */
import { DateTime } from 'luxon';
import type { ScheduleWindows } from '@content-move/shared';

export interface ExistingPublication {
  scheduledAt: Date;
  sourceId: string;
}

export interface PlanSlotInput {
  now: Date;
  timezone: string;
  windows: ScheduleWindows;
  maxPostsPerDay: number;
  minIntervalMinutes: number;
  jitterMinutes: number;
  maxClipsPerSourcePerDay: number;
  sourceId: string;
  existing: ExistingPublication[];
  /** Детерминированный сдвиг в [-1, 1] для тестов; по умолчанию случайный. */
  jitterFactor?: number;
  /** Горизонт поиска в днях. */
  horizonDays?: number;
}

const DAY_KEYS: (keyof ScheduleWindows)[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/**
 * Возвращает ближайший подходящий момент публикации (UTC) или null, если в
 * пределах горизонта свободного слота нет.
 */
export function planSlot(input: PlanSlotInput): Date | null {
  const {
    now,
    timezone,
    windows,
    maxPostsPerDay,
    minIntervalMinutes,
    jitterMinutes,
    maxClipsPerSourcePerDay,
    sourceId,
    existing,
    horizonDays = 14,
  } = input;

  const jitterFactor = input.jitterFactor ?? Math.random() * 2 - 1;
  const nowZoned = DateTime.fromJSDate(now, { zone: timezone });

  // Существующие времена в зоне аккаунта (для подсчётов по дням и интервалов).
  const existingZoned = existing.map((e) => ({
    dt: DateTime.fromJSDate(e.scheduledAt, { zone: timezone }),
    sourceId: e.sourceId,
  }));

  for (let dayOffset = 0; dayOffset <= horizonDays; dayOffset += 1) {
    const day = nowZoned.plus({ days: dayOffset }).startOf('day');
    const dayKey = DAY_KEYS[day.weekday % 7]!; // luxon weekday: 1=Mon..7=Sun
    const timesForDay = windows[dayKey] ?? [];

    // Публикации этого календарного дня (в зоне аккаунта).
    const sameDay = existingZoned.filter((e) => e.dt.hasSame(day, 'day'));
    if (sameDay.length >= maxPostsPerDay) continue;
    const sameDaySameSource = sameDay.filter((e) => e.sourceId === sourceId).length;
    if (sameDaySameSource >= maxClipsPerSourcePerDay) continue;

    for (const hhmm of [...timesForDay].sort()) {
      const [h, m] = hhmm.split(':').map(Number);
      // set() корректно разрешает локальное время с учётом DST.
      let candidate = day.set({ hour: h, minute: m, second: 0, millisecond: 0 });
      // Случайный сдвиг ±jitter.
      candidate = candidate.plus({ minutes: Math.round(jitterFactor * jitterMinutes) });

      if (candidate <= nowZoned) continue;

      // Мин. интервал от всех существующих и уже «забронированных» в этом проходе.
      const tooClose = existingZoned.some(
        (e) => Math.abs(e.dt.diff(candidate, 'minutes').minutes) < minIntervalMinutes,
      );
      if (tooClose) continue;

      // Лимит на сутки с учётом сдвига (сдвиг мог перенести на соседний день).
      const candDayCount = existingZoned.filter((e) => e.dt.hasSame(candidate, 'day')).length;
      if (candDayCount >= maxPostsPerDay) continue;
      const candSourceCount = existingZoned.filter(
        (e) => e.dt.hasSame(candidate, 'day') && e.sourceId === sourceId,
      ).length;
      if (candSourceCount >= maxClipsPerSourcePerDay) continue;

      return candidate.toUTC().toJSDate();
    }
  }
  return null;
}

/**
 * Планирует сразу N слотов подряд (например, для нескольких готовых клипов),
 * учитывая уже выбранные в этом же вызове.
 */
export function planSlots(
  base: Omit<PlanSlotInput, 'sourceId'> & { requests: { sourceId: string }[] },
): (Date | null)[] {
  const chosen: ExistingPublication[] = [...base.existing];
  const result: (Date | null)[] = [];
  for (const req of base.requests) {
    const slot = planSlot({ ...base, sourceId: req.sourceId, existing: chosen });
    result.push(slot);
    if (slot) chosen.push({ scheduledAt: slot, sourceId: req.sourceId });
  }
  return result;
}
