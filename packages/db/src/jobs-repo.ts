/**
 * Запись истории задач (таблица jobs) — основа карточки видео (ТЗ 8, 10).
 */
import { prisma } from './client.js';

export async function startJob(params: {
  id: string;
  type: string;
  entityType: string;
  entityId: string;
  attempt: number;
  workerId: string;
  traceId: string;
}): Promise<void> {
  await prisma.job.upsert({
    where: { id: params.id },
    create: {
      id: params.id,
      type: params.type,
      entityType: params.entityType,
      entityId: params.entityId,
      attempt: params.attempt,
      workerId: params.workerId,
      traceId: params.traceId,
      status: 'RUNNING',
      startedAt: new Date(),
      progress: 0,
    },
    update: {
      status: 'RUNNING',
      attempt: params.attempt,
      workerId: params.workerId,
      startedAt: new Date(),
    },
  });
}

export async function finishJob(id: string, log?: unknown): Promise<void> {
  const job = await prisma.job.findUnique({ where: { id } });
  const startedAt = job?.startedAt ?? new Date();
  await prisma.job.update({
    where: { id },
    data: {
      status: 'SUCCEEDED',
      finishedAt: new Date(),
      durationMs: Date.now() - startedAt.getTime(),
      progress: 100,
      log: log === undefined ? undefined : (log as object),
    },
  });
}

export async function failJob(id: string, error: string, log?: unknown): Promise<void> {
  const job = await prisma.job.findUnique({ where: { id } });
  const startedAt = job?.startedAt ?? new Date();
  await prisma.job.update({
    where: { id },
    data: {
      status: 'FAILED',
      finishedAt: new Date(),
      durationMs: Date.now() - startedAt.getTime(),
      error,
      log: log === undefined ? undefined : (log as object),
    },
  });
}
