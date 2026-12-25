/**
 * publish.poll (ТЗ 6.6): опрос статуса обработки на платформе. Пока processing —
 * перепубликуем с задержкой. По публикации — PUBLISHED + событие + задачи stats
 * через 24 и 72 ч (опционально).
 */
import { randomUUID } from 'node:crypto';
import { decryptToken, prisma, transition } from '@content-move/db';
import { publishEvent, publishRetry, releasePublishGuard, type WorkerContext } from '@content-move/queue';
import {
  EntityType,
  ErrorCode,
  EventType,
  JobType,
  PublicationStatus,
  Queue,
  RetryQueue,
  WorkerError,
} from '@content-move/shared';
import { BROWSER_JOB_PREFIX, getPublisher } from '@content-move/providers';

const MAX_POLLS = 60;

/** Без этого повтор после отказа площадки молча пропускался бы как «уже отправлено». */
async function allowRetry(publicationId: string): Promise<void> {
  await prisma.publication.update({ where: { id: publicationId }, data: { externalPostId: null } });
  await releasePublishGuard(publicationId);
}

export async function handlePublishPoll(ctx: WorkerContext): Promise<void> {
  const pub = await prisma.publication.findUnique({
    where: { id: ctx.msg.entityId },
    include: { account: true },
  });
  if (!pub || !pub.externalPostId) throw WorkerError.fatal(ErrorCode.UNKNOWN, 'нет внешнего поста');
  if (pub.status === PublicationStatus.PUBLISHED) return;

  const pollAttempt = Number(ctx.msg.payload.pollAttempt ?? 0);
  const browser = pub.externalPostId.startsWith(BROWSER_JOB_PREFIX);
  if (pollAttempt > MAX_POLLS) {
    if (browser) await allowRetry(pub.id);
    throw WorkerError.fatal(
      ErrorCode.UPLOAD_FAILED,
      browser ? 'Chrome не сообщил результат за полчаса. Проверьте профиль TikTok, прежде чем повторять' : 'превышено число опросов статуса',
    );
  }

  const accessToken = decryptToken(pub.account.accessTokenEnc ?? '');
  const pb = getPublisher(pub.account.platform, browser ? 'browser' : ctx.msg.payload.via);
  const status = await pb.checkStatus(pub.externalPostId, accessToken, pub.account.handle);

  if (status.state === 'failed') {
    await allowRetry(pub.id);
    await transition(EntityType.PUBLICATION, pub.id, pub.status, PublicationStatus.FAILED, {
      data: { errorCode: ErrorCode.UPLOAD_FAILED, errorMessage: status.error ?? 'processing failed' },
    });
    throw WorkerError.fatal(ErrorCode.UPLOAD_FAILED, status.error ?? 'processing failed');
  }

  if (status.state === 'processing') {
    await publishRetry(RetryQueue.S30, Queue.PUBLISH_POLL, {
      jobId: randomUUID(),
      type: JobType.PUBLISH_POLL,
      entityType: 'publication',
      entityId: pub.id,
      attempt: 0,
      traceId: ctx.msg.traceId,
      payload: { ...ctx.msg.payload, pollAttempt: pollAttempt + 1 },
      createdAt: new Date().toISOString(),
    });
    await ctx.progress('processing', Math.min(95, 80 + pollAttempt));
    return;
  }

  // published
  await transition(EntityType.PUBLICATION, pub.id, PublicationStatus.PROCESSING, PublicationStatus.PUBLISHED, {
    data: { publishedAt: new Date(), externalPostId: browser ? status.postId : undefined, externalUrl: status.url || pub.externalUrl, errorCode: null, errorMessage: null },
  });
  await publishEvent({
    type: EventType.PUBLICATION_PUBLISHED,
    publicationId: pub.id,
    platform: pub.account.platform,
    url: status.url ?? pub.externalUrl ?? '',
  });

  // Опциональный сбор статистики через 24 и 72 ч (ТЗ 6.6). Здесь ставим с задержкой.
  await publishRetry(RetryQueue.M10, Queue.STATS_COLLECT, {
    jobId: randomUUID(),
    type: JobType.STATS,
    entityType: 'publication',
    entityId: pub.id,
    attempt: 0,
    traceId: ctx.msg.traceId,
    payload: { window: '24h' },
    createdAt: new Date().toISOString(),
  });
  await ctx.progress('published', 100);
}
