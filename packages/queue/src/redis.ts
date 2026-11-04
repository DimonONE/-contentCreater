/**
 * Redis-слой (ТЗ 7.3): локи, счётчики квот/бюджетов, token bucket rate limit,
 * идемпотентность публикации, pub/sub событий, кэш настроек.
 */
import { Redis } from 'ioredis';
import Redlock from 'redlock';
import { REDIS_EVENTS_CHANNEL, type AppEvent } from '@content-move/shared';

let client: Redis | undefined;
let subscriber: Redis | undefined;
let redlock: Redlock | undefined;

export function getRedis(): Redis {
  if (!client) {
    client = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
      maxRetriesPerRequest: null,
    });
  }
  return client;
}

export function getSubscriber(): Redis {
  if (!subscriber) {
    subscriber = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
  }
  return subscriber;
}

export function getRedlock(): Redlock {
  if (!redlock) {
    redlock = new Redlock([getRedis()], { retryCount: 0 });
  }
  return redlock;
}

// ─── Локи сущностей (lock:{entity}:{id}) ────────────────────────────────────
export async function withEntityLock<T>(
  entityType: string,
  entityId: string,
  ttlMs: number,
  fn: () => Promise<T>,
): Promise<T | null> {
  const resource = `lock:${entityType}:${entityId}`;
  let lock;
  try {
    lock = await getRedlock().acquire([resource], ttlMs);
  } catch {
    // Лок занят — другой воркер уже обрабатывает (повторная доставка).
    return null;
  }
  try {
    return await fn();
  } finally {
    await lock.release().catch(() => undefined);
  }
}

/** Лидер-лок планировщика (scheduler:leader). */
export async function tryBecomeLeader(key: string, ttlMs: number, holderId: string): Promise<boolean> {
  const res = await getRedis().set(key, holderId, 'PX', ttlMs, 'NX');
  if (res === 'OK') return true;
  // Продлеваем, если лидер уже мы.
  const current = await getRedis().get(key);
  if (current === holderId) {
    await getRedis().pexpire(key, ttlMs);
    return true;
  }
  return false;
}

// ─── Квоты и бюджеты ────────────────────────────────────────────────────────
/** Расход квоты YouTube: quota:youtube:{date PT}. Возвращает новое значение. */
export async function addYoutubeQuota(units: number, datePt: string): Promise<number> {
  const key = `quota:youtube:${datePt}`;
  const val = await getRedis().incrby(key, units);
  await getRedis().expire(key, 60 * 60 * 36); // 36 ч, переживает смену суток PT
  return val;
}

export async function getYoutubeQuota(datePt: string): Promise<number> {
  return Number((await getRedis().get(`quota:youtube:${datePt}`)) ?? 0);
}

/** Бюджет ElevenLabs: budget:elevenlabs:{month} (в минутах/кредитах). */
export async function addElevenlabsBudget(amount: number, month: string): Promise<number> {
  const key = `budget:elevenlabs:${month}`;
  const val = await getRedis().incrbyfloat(key, amount);
  await getRedis().expire(key, 60 * 60 * 24 * 40);
  return Number(val);
}

export async function getElevenlabsBudget(month: string): Promise<number> {
  return Number((await getRedis().get(`budget:elevenlabs:${month}`)) ?? 0);
}

/**
 * Token bucket rate limit: ratelimit:{provider}. Возвращает true, если запрос
 * разрешён. Простая реализация на INCR + EXPIRE окна.
 */
export async function rateLimit(provider: string, max: number, windowSec: number): Promise<boolean> {
  const key = `ratelimit:${provider}:${Math.floor(Date.now() / 1000 / windowSec)}`;
  const n = await getRedis().incr(key);
  if (n === 1) await getRedis().expire(key, windowSec);
  return n <= max;
}

// ─── Идемпотентность публикации (publish:{id}, SET NX) ──────────────────────
export async function acquirePublishGuard(publicationId: string, ttlSec = 3600): Promise<boolean> {
  const res = await getRedis().set(`publish:${publicationId}`, '1', 'EX', ttlSec, 'NX');
  return res === 'OK';
}

/** Снять защиту, если загрузка сорвалась до того, как платформа приняла ролик. */
export async function releasePublishGuard(publicationId: string): Promise<void> {
  await getRedis().del(`publish:${publicationId}`);
}

// ─── Прогресс (progress:{jobId}) ────────────────────────────────────────────
export async function setProgress(jobId: string, step: string, percent: number): Promise<void> {
  await getRedis().hset(`progress:${jobId}`, { step, percent: String(percent) });
  await getRedis().expire(`progress:${jobId}`, 3600);
}

// ─── pub/sub событий для панели ─────────────────────────────────────────────
export async function publishEvent(event: AppEvent): Promise<void> {
  await getRedis().publish(REDIS_EVENTS_CHANNEL, JSON.stringify(event));
}

export function subscribeEvents(handler: (event: AppEvent) => void): Redis {
  const sub = getSubscriber();
  void sub.subscribe(REDIS_EVENTS_CHANNEL);
  sub.on('message', (_channel, message) => {
    try {
      handler(JSON.parse(message) as AppEvent);
    } catch {
      /* ignore malformed */
    }
  });
  return sub;
}

export async function closeRedis(): Promise<void> {
  await client?.quit().catch(() => undefined);
  await subscriber?.quit().catch(() => undefined);
  client = undefined;
  subscriber = undefined;
}
