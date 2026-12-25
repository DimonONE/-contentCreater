/**
 * publish.poll (ТЗ 6.6): опрос статуса обработки на платформе. Пока processing —
 * перепубликуем с задержкой. По публикации — PUBLISHED + событие + задачи stats
 * через 24 и 72 ч (опционально).
 */
import { randomUUID } from 'node:crypto';
import { decryptToken, prisma, transition } from '@content-move/db';
import { publishEvent, publishRetry, type WorkerContext } from '@content-move/queue';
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
import { getPublisher } from '@content-move/providers';

const MAX_POLLS = 60;

export async function handlePublishPoll(ctx: WorkerContext): Promise<void> {
  const pub = await prisma.publication.findUnique({
    where: { id: ctx.msg.entityId },
    include: { account: true },
  });
  if (!pub || !pub.externalPostId) throw WorkerError.fatal(ErrorCode.UNKNOWN, 'нет внешнего поста');
  if (pub.status === PublicationStatus.PUBLISHED) return;

  const pollAttempt = Number(ctx.msg.payload.pollAttempt ?? 0);
  if (pollAttempt > MAX_POLLS) throw WorkerError.fatal(ErrorCode.UPLOAD_FAILED, 'превышено число опросов статуса');

  const accessToken = decryptToken(pub.account.accessTokenEnc ?? '');
  const pb = getPublisher(pub.account.platform, ctx.msg.payload.via);
  const status = await pb.checkStatus(pub.externalPostId, accessToken, pub.account.handle);

  if (status.state === 'failed') {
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
    data: { publishedAt: new Date(), externalUrl: status.url || pub.externalUrl, errorCode: null, errorMessage: null },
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
