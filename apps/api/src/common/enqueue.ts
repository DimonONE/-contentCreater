import { randomUUID } from 'node:crypto';
import { publishJob } from '@content-move/queue';
import type { JobMessage } from '@content-move/shared';

/** API ставит задачи в RabbitMQ напрямую (онлайн-действия оператора, ТЗ 3). */
export async function enqueueJob(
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
  await publishJob(routingKey, msg);
}
