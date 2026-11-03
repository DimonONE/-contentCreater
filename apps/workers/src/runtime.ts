/**
 * Общий рантайм воркеров: регистрация потребителей по типу, outbox-постановка
 * следующих задач (в той же транзакции, что и смена статуса), интеграция с
 * историей задач и realtime-событиями.
 */
import { randomUUID } from 'node:crypto';
import { failJob, finishJob, prisma, startJob } from '@content-move/db';
import { publishEvent, startConsumer, type JobHandler } from '@content-move/queue';
import { EventType, type JobMessage } from '@content-move/shared';
import { logger } from './logger.js';

export const WORKER_ID = `${process.env.WORKER_TYPE ?? 'worker'}-${randomUUID().slice(0, 8)}`;
export const MAX_ATTEMPTS = Number(process.env.MAX_ATTEMPTS ?? 3);

/** Prisma-транзакционный клиент. */
export type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Поставить следующую задачу через outbox (в переданной транзакции). */
export async function enqueue(
  tx: Tx,
  routingKey: string,
  type: string,
  entityType: string,
  entityId: string,
  payload: Record<string, unknown> = {},
): Promise<void> {
  const msg: JobMessage = {
    jobId: randomUUID(),
    type,
    entityType,
    entityId,
    attempt: 0,
    traceId: randomUUID(),
    payload,
    createdAt: new Date().toISOString(),
  };
  await tx.outbox.create({ data: { routingKey, payload: msg as object } });
}

/**
 * Регистрирует потребителя очереди с обёрткой: история задач + событие о провале.
 * onDead переводит сущность в FAILED с кодом ошибки.
 */
export function registerQueue(params: {
  queue: string;
  type: string;
  prefetch: number;
  handler: JobHandler;
  onDeadMarkFailed: (entityId: string, errorCode: string, message: string) => Promise<void>;
}): Promise<void> {
  return startConsumer({
    queue: params.queue,
    prefetch: params.prefetch,
    maxAttempts: MAX_ATTEMPTS,
    workerId: WORKER_ID,
    handler: async (ctx) => {
      await startJob({
        id: ctx.msg.jobId,
        type: params.type,
        entityType: ctx.msg.entityType,
        entityId: ctx.msg.entityId,
        attempt: ctx.msg.attempt,
        workerId: WORKER_ID,
        traceId: ctx.msg.traceId,
      });
      try {
        await params.handler(ctx);
        await finishJob(ctx.msg.jobId);
      } catch (e) {
        await failJob(ctx.msg.jobId, e instanceof Error ? e.message : String(e));
        throw e;
      }
    },
    onProgress: async (e) => {
      await publishEvent({
        type: EventType.JOB_PROGRESS,
        jobId: e.jobId,
        entityId: e.entityId,
        step: e.step,
        percent: e.percent,
        message: e.message,
      });
    },
    onFailed: async (e) => {
      await publishEvent({
        type: EventType.JOB_FAILED,
        jobId: e.jobId,
        entityId: e.entityId,
        errorCode: e.errorCode,
        message: e.message,
        attempt: e.attempt,
        willRetry: e.willRetry,
      });
    },
    onDead: async (msg, err) => {
      logger.error({ jobId: msg.jobId, err: err.message }, 'задача отправлена в dead');
      await params
        .onDeadMarkFailed(msg.entityId, 'UNKNOWN', err.message)
        .catch((e2) => logger.error({ err: e2 }, 'onDeadMarkFailed failed'));
    },
  });
}

/** Публикатор события смены статуса (используется transition()). */
export const publisher = publishEvent;
