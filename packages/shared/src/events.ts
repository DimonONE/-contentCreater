/**
 * Realtime-события (ТЗ 9). Воркеры публикуют их в Redis-канал `events`,
 * API рассылает подписанным клиентам через Socket.IO namespace /events.
 */
import { z } from 'zod';

export const REDIS_EVENTS_CHANNEL = 'events';

export const EventType = {
  ENTITY_STATUS: 'entity.status',
  JOB_PROGRESS: 'job.progress',
  JOB_FAILED: 'job.failed',
  PUBLICATION_PUBLISHED: 'publication.published',
  QUEUES_STATS: 'queues.stats',
  ALERT: 'alert',
} as const;
export type EventType = (typeof EventType)[keyof typeof EventType];

export const EntityType = {
  SOURCE: 'source',
  CLIP: 'clip',
  CLIP_VARIANT: 'clip_variant',
  PUBLICATION: 'publication',
} as const;
export type EntityType = (typeof EntityType)[keyof typeof EntityType];

export const entityStatusEvent = z.object({
  type: z.literal(EventType.ENTITY_STATUS),
  entityType: z.nativeEnum(EntityType),
  entityId: z.string(),
  from: z.string(),
  to: z.string(),
  at: z.string(),
});

export const jobProgressEvent = z.object({
  type: z.literal(EventType.JOB_PROGRESS),
  jobId: z.string(),
  entityId: z.string(),
  step: z.string(),
  percent: z.number().min(0).max(100),
  message: z.string().optional(),
});

export const jobFailedEvent = z.object({
  type: z.literal(EventType.JOB_FAILED),
  jobId: z.string(),
  entityId: z.string(),
  errorCode: z.string(),
  message: z.string(),
  attempt: z.number(),
  willRetry: z.boolean(),
});

export const publicationPublishedEvent = z.object({
  type: z.literal(EventType.PUBLICATION_PUBLISHED),
  publicationId: z.string(),
  platform: z.string(),
  url: z.string(),
});

export const queuesStatsEvent = z.object({
  type: z.literal(EventType.QUEUES_STATS),
  queues: z.array(
    z.object({ name: z.string(), messages: z.number(), consumers: z.number() }),
  ),
});

export const alertEvent = z.object({
  type: z.literal(EventType.ALERT),
  severity: z.enum(['info', 'warning', 'critical']),
  code: z.string(),
  message: z.string(),
});

export const appEvent = z.discriminatedUnion('type', [
  entityStatusEvent,
  jobProgressEvent,
  jobFailedEvent,
  publicationPublishedEvent,
  queuesStatsEvent,
  alertEvent,
]);

export type AppEvent = z.infer<typeof appEvent>;
export type EntityStatusEvent = z.infer<typeof entityStatusEvent>;
export type JobProgressEvent = z.infer<typeof jobProgressEvent>;
export type JobFailedEvent = z.infer<typeof jobFailedEvent>;
export type AlertEvent = z.infer<typeof alertEvent>;
