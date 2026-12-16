/** Ежедневная пачка мемов: идеи → записи → очередь картинок. Публикует по-прежнему пользователь. */
import { prisma, recentMemeTexts } from '@content-move/db';
import { generateMemeIdeas } from '@content-move/providers';
import { loadSettings } from '@content-move/queue';
import { JobType, Queue, type JobMessage, type MemesSettings } from '@content-move/shared';
import { logger } from './logger.js';

const STATE_KEY = 'memes:daily';
const RETRY_MS = 15 * 60_000;
let busy = false;
let nextTryAt = 0;

/** Пора ли делать пачку. Возвращает локальную дату (YYYY-MM-DD) или null. */
export function dueDay(s: Pick<MemesSettings, 'dailyCount' | 'time' | 'timezone'>, lastDay: string | null, now: Date): string | null {
  if (!s.dailyCount) return null;
  // sv-SE даёт «2026-12-08 08:00»
  const [day, time] = now.toLocaleString('sv-SE', { timeZone: s.timezone, dateStyle: 'short', timeStyle: 'short' }).split(' ') as [string, string];
  return day !== lastDay && time >= s.time ? day : null;
}

export async function runDailyMemes(makeMsg: (type: string, entityType: string, entityId: string) => JobMessage): Promise<void> {
  if (busy || Date.now() < nextTryAt) return;
  busy = true;
  try {
    const { memes: s } = await loadSettings();
    const state = await prisma.setting.findUnique({ where: { key: STATE_KEY } });
    const day = dueDay(s, (state?.value as { day?: string } | undefined)?.day ?? null, new Date());
    if (!day) return;
    const ideas = await generateMemeIdeas({ lang: s.lang, count: s.dailyCount, recent: await recentMemeTexts(s.lang) });
    // Всё в одной транзакции: после сбоя не будет ни второй пачки, ни мемов без задачи.
    await prisma.$transaction(async (tx) => {
      for (const idea of ideas) {
        const meme = await tx.meme.create({ data: { ...idea, lang: s.lang } });
        await tx.outbox.create({ data: { routingKey: Queue.MEME_GENERATE, payload: makeMsg(JobType.MEME, 'meme', meme.id) as object } });
      }
      await tx.setting.upsert({ where: { key: STATE_KEY }, create: { key: STATE_KEY, value: { day } }, update: { value: { day } } });
    });
    logger.info({ day, count: ideas.length }, 'ежедневные мемы поставлены в очередь');
  } catch (e) {
    nextTryAt = Date.now() + RETRY_MS;
    logger.error({ err: e }, 'ежедневные мемы не получились, повтор через 15 минут');
  } finally {
    busy = false;
  }
}
