/**
 * Scheduler (ТЗ 3, 7.2): один активный лидер через Redis-лок. Отвечает за:
 *  - outbox-релей (публикация задач из БД в RabbitMQ без потерь);
 *  - диспетчер наступивших публикаций (каждые 30 с);
 *  - cron поиска по правилам;
 *  - ежедневную пачку мемов;
 *  - автопланирование готовых клипов;
 *  - обновление OAuth-токенов;
 *  - очистку хранилища;
 *  - трансляцию глубины очередей в панель.
 */
import { randomUUID } from 'node:crypto';
import { Cron } from 'croner';
import { decryptToken, encryptToken, prisma, Prisma } from '@content-move/db';
import { isMockPlatform, tiktokRefresh } from '@content-move/providers';
import {
  assertTopology,
  fetchQueueStats,
  loadSettings,
  publishEvent,
  publishJob,
  tryBecomeLeader,
} from '@content-move/queue';
import {
  EventType,
  JobType,
  Platform,
  PublicationStatus,
  Queue,
  type JobMessage,
} from '@content-move/shared';
import { autoplanReadyVariants } from './autoplan.js';
import { runDailyMemes } from './daily-memes.js';
import { logger } from './logger.js';

const LEADER_KEY = 'scheduler:leader';
const LEADER_TTL_MS = 60_000;
const HOLDER = randomUUID();

let isLeader = false;

async function leaderTick(): Promise<void> {
  isLeader = await tryBecomeLeader(LEADER_KEY, LEADER_TTL_MS, HOLDER);
}

function makeMsg(type: string, entityType: string, entityId: string, payload: Record<string, unknown> = {}): JobMessage {
  return {
    jobId: randomUUID(),
    type,
    entityType,
    entityId,
    attempt: 0,
    traceId: randomUUID(),
    payload,
    createdAt: new Date().toISOString(),
  };
}

// ─── Outbox-релей (ТЗ 7.1) ────────────────────────────────────────────────
async function relayOutbox(): Promise<void> {
  if (!isLeader) return;
  const rows = await prisma.outbox.findMany({
    where: { sentAt: null },
    orderBy: { createdAt: 'asc' },
    take: 100,
  });
  for (const row of rows) {
    try {
      await publishJob(row.routingKey, row.payload as unknown as JobMessage);
      await prisma.outbox.update({ where: { id: row.id }, data: { sentAt: new Date() } });
    } catch (e) {
      logger.error({ err: e, id: row.id }, 'outbox relay failed');
    }
  }
}

// ─── Диспетчер публикаций (ТЗ 7.2) ────────────────────────────────────────
async function dispatchPublications(): Promise<void> {
  if (!isLeader) return;
  const settings = await loadSettings();
  const leadMs = settings.publishing.youtubeNativeSchedule
    ? settings.publishing.uploadLeadMinutes * 60_000
    : 0;
  const now = new Date();
  const horizon = new Date(now.getTime() + 30_000 + leadMs);

  // FOR UPDATE SKIP LOCKED — безопасно при нескольких инстансах.
  await prisma.$transaction(async (tx) => {
    const due = await tx.$queryRaw<{ id: string; platform: string; scheduled_at: Date }[]>(Prisma.sql`
      SELECT p.id, a.platform, p.scheduled_at
      FROM publications p
      JOIN platform_accounts a ON a.id = p.platform_account_id
      WHERE p.status = 'SCHEDULED' AND p.scheduled_at <= ${horizon}
        -- TikTok без подтверждения пользователя (экран Direct Post) не отправляем
        AND (a.platform <> 'TIKTOK' OR p.platform_settings IS NOT NULL)
      FOR UPDATE SKIP LOCKED
      LIMIT 50
    `);

    for (const row of due) {
      const lateMs = now.getTime() - row.scheduled_at.getTime();
      // Пропущенный слот: если опоздание > max_delay — перенос (оставляем SCHEDULED,
      // автоплан пересчитает), иначе публикуем сразу.
      if (lateMs > settings.publishing.maxDelayMinutes * 60_000) {
        logger.warn({ id: row.id, lateMs }, 'пропущен слот — перенос');
        await tx.publication.update({ where: { id: row.id }, data: { scheduledAt: null, status: PublicationStatus.DRAFT } });
        await publishEvent({
          type: EventType.ALERT,
          severity: 'warning',
          code: 'MISSED_SLOT',
          message: `Публикация ${row.id} пропустила слот и перенесена в черновики`,
        });
        continue;
      }

      await tx.publication.update({
        where: { id: row.id },
        data: { status: PublicationStatus.QUEUED },
      });
      const queue = row.platform === 'YOUTUBE' ? Queue.PUBLISH_YOUTUBE : Queue.PUBLISH_TIKTOK;
      // outbox в той же транзакции — гарантия доставки.
      await tx.outbox.create({
        data: { routingKey: queue, payload: makeMsg(JobType.PUBLISH, 'publication', row.id) as object },
      });
      await publishEvent({
        type: EventType.ENTITY_STATUS,
        entityType: 'publication',
        entityId: row.id,
        from: PublicationStatus.SCHEDULED,
        to: PublicationStatus.QUEUED,
        at: new Date().toISOString(),
      });
    }
  });
}

// ─── Cron поиска (ТЗ 6.1) ──────────────────────────────────────────────────
async function runDiscoveryCron(): Promise<void> {
  if (!isLeader) return;
  const rules = await prisma.discoveryRule.findMany({ where: { enabled: true } });
  const now = new Date();
  for (const rule of rules) {
    try {
      // previousRun() у croner — время последнего фактического срабатывания задачи (для
      // объекта без функции всегда null), поэтому считаем от lastRunAt: пора, если
      // следующий по расписанию момент после прошлого запуска уже наступил.
      const due = rule.lastRunAt ? new Cron(rule.cron).nextRun(rule.lastRunAt) : now;
      if (due && due <= now) {
        await prisma.discoveryRule.update({ where: { id: rule.id }, data: { lastRunAt: now } });
        await prisma.outbox.create({
          data: {
            routingKey: Queue.DISCOVERY_RUN,
            payload: makeMsg(JobType.DISCOVERY, 'rule', rule.id) as object,
          },
        });
        logger.info({ ruleId: rule.id }, 'discovery по cron поставлен в очередь');
      }
    } catch (e) {
      logger.error({ err: e, ruleId: rule.id }, 'ошибка cron правила');
    }
  }
}

// ─── Обновление OAuth-токенов ──────────────────────────────────────────────
async function refreshTokens(): Promise<void> {
  if (!isLeader) return;
  const soon = new Date(Date.now() + 10 * 60_000);
  const accounts = await prisma.platformAccount.findMany({
    where: { status: 'ACTIVE', expiresAt: { lte: soon } },
  });
  for (const a of accounts) {
    // Заглушки: токен фиктивный — просто продлеваем, без тревог в панели.
    if (isMockPlatform(a.platform)) {
      await prisma.platformAccount.update({ where: { id: a.id }, data: { expiresAt: new Date(Date.now() + 86_400_000) } });
      continue;
    }
    if (a.platform !== Platform.TIKTOK || !a.refreshTokenEnc) {
      await alert('warning', 'TOKEN_EXPIRING', `Токен аккаунта ${a.displayName} скоро истечёт — переподключите аккаунт`);
      continue;
    }
    try {
      // TikTok: access 24 ч, refresh 365 дней; refresh_token при обновлении может смениться.
      const t = await tiktokRefresh(decryptToken(a.refreshTokenEnc));
      await prisma.platformAccount.update({
        where: { id: a.id },
        data: {
          accessTokenEnc: encryptToken(t.accessToken),
          refreshTokenEnc: t.refreshToken ? encryptToken(t.refreshToken) : undefined,
          expiresAt: t.expiresAt,
        },
      });
      logger.info({ accountId: a.id }, 'токен TikTok обновлён');
    } catch (e) {
      const msg = (e as Error).message;
      // Отозван/просрочен refresh — только переподключение; сеть и 5xx — повторим через 5 мин.
      const revoked = /invalid_grant|invalid_request|access_denied|expired/i.test(msg);
      if (revoked) await prisma.platformAccount.update({ where: { id: a.id }, data: { status: 'EXPIRED' } });
      logger.warn({ accountId: a.id, err: msg }, 'не удалось обновить токен');
      await alert(
        revoked ? 'critical' : 'warning',
        'TOKEN_REFRESH_FAILED',
        revoked
          ? `Доступ к ${a.displayName} истёк — переподключите аккаунт в «Аккаунтах»`
          : `Не удалось обновить токен ${a.displayName}, повторю позже`,
      );
    }
  }
}

function alert(severity: 'warning' | 'critical', code: string, message: string) {
  return publishEvent({ type: EventType.ALERT, severity, code, message });
}

// ─── Очистка хранилища (ТЗ 11) ─────────────────────────────────────────────
async function cleanup(): Promise<void> {
  if (!isLeader) return;
  const settings = await loadSettings();
  const cutoff = new Date(Date.now() - settings.system.retentionDays * 86_400_000);
  // Архивация истории задач старше 90 дней.
  const jobsCutoff = new Date(Date.now() - 90 * 86_400_000);
  const { count } = await prisma.job.deleteMany({ where: { createdAt: { lt: jobsCutoff } } });
  if (count) logger.info({ count }, 'архивированы старые задачи');
  // Реальное удаление медиа — через S3 lifecycle; здесь лишь лог.
  logger.debug({ cutoff }, 'cleanup tick');
}

// ─── Статистика очередей (ТЗ 9) ────────────────────────────────────────────
async function broadcastQueueStats(): Promise<void> {
  if (!isLeader) return;
  const queues = await fetchQueueStats();
  await publishEvent({ type: EventType.QUEUES_STATS, queues });
}

async function main(): Promise<void> {
  await assertTopology();
  logger.info({ holder: HOLDER }, 'scheduler запущен');

  await leaderTick();
  setInterval(() => void leaderTick(), 30_000);

  // Разные периоды для разных задач.
  setInterval(() => void relayOutbox(), 1_000);
  setInterval(() => void dispatchPublications(), 30_000);
  setInterval(() => void runDiscoveryCron(), 60_000);
  setInterval(() => void (isLeader && runDailyMemes(makeMsg)), 60_000);
  setInterval(() => void autoplanReadyVariants().catch((e) => logger.error({ err: e }, 'autoplan')), 20_000);
  setInterval(() => void refreshTokens(), 5 * 60_000);
  setInterval(() => void cleanup(), 60 * 60_000);
  setInterval(() => void broadcastQueueStats(), 5_000);

  process.on('SIGTERM', () => process.exit(0));
}

main().catch((e) => {
  logger.error({ err: e }, 'scheduler crashed');
  process.exit(1);
});
