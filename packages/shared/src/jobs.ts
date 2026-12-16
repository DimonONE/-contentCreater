/**
 * Имена очередей, типы задач и конверт сообщения (ТЗ 7).
 * Тяжёлые данные не кладём в сообщение — только ключи S3.
 */
import { z } from 'zod';
import { ErrorCode, ErrorKind } from './enums.js';

export const EXCHANGE = 'pipeline';
export const DLX_EXCHANGE = 'pipeline.dlx';
export const DEAD_QUEUE = 'pipeline.dead';

/** Очереди (quorum, durable). routing key == имя очереди. */
export const Queue = {
  DISCOVERY_RUN: 'discovery.run',
  SOURCE_DOWNLOAD: 'source.download',
  SOURCE_ANALYZE: 'source.analyze',
  CLIP_CUT: 'clip.cut',
  CLIP_DUB: 'clip.dub',
  CLIP_DUB_POLL: 'clip.dub.poll',
  CLIP_RENDER: 'clip.render',
  PUBLISH_YOUTUBE: 'publish.youtube',
  PUBLISH_TIKTOK: 'publish.tiktok',
  PUBLISH_POLL: 'publish.poll',
  STATS_COLLECT: 'stats.collect',
  MEME_GENERATE: 'meme.generate',
} as const;
export type Queue = (typeof Queue)[keyof typeof Queue];
export const ALL_QUEUES: Queue[] = Object.values(Queue);

/** Очереди ретраев (TTL + dead-letter обратно в pipeline). */
export const RetryQueue = {
  S30: 'retry.30s',
  M2: 'retry.2m',
  M10: 'retry.10m',
} as const;
export type RetryQueue = (typeof RetryQueue)[keyof typeof RetryQueue];

export const RETRY_TTL_MS: Record<RetryQueue, number> = {
  [RetryQueue.S30]: 30_000,
  [RetryQueue.M2]: 120_000,
  [RetryQueue.M10]: 600_000,
};

/** Выбор очереди ретрая по номеру попытки. */
export function retryQueueForAttempt(attempt: number): RetryQueue {
  if (attempt <= 1) return RetryQueue.S30;
  if (attempt === 2) return RetryQueue.M2;
  return RetryQueue.M10;
}

export const JobType = {
  DISCOVERY: 'discovery',
  DOWNLOAD: 'download',
  ANALYZE: 'analyze',
  CUT: 'cut',
  DUB: 'dub',
  DUB_POLL: 'dub.poll',
  RENDER: 'render',
  PUBLISH: 'publish',
  PUBLISH_POLL: 'publish.poll',
  STATS: 'stats',
  MEME: 'meme',
} as const;
export type JobType = (typeof JobType)[keyof typeof JobType];

export const jobMessageSchema = z.object({
  jobId: z.string(),
  type: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  attempt: z.number().int().nonnegative(),
  traceId: z.string(),
  payload: z.record(z.unknown()).default({}),
  createdAt: z.string(),
});
export type JobMessage = z.infer<typeof jobMessageSchema>;

/** Ошибка воркера с классификацией retryable/fatal. */
export class WorkerError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly kind: ErrorKind = ErrorKind.RETRYABLE,
  ) {
    super(message);
    this.name = 'WorkerError';
  }

  static fatal(code: ErrorCode, message: string): WorkerError {
    return new WorkerError(code, message, ErrorKind.FATAL);
  }

  static retryable(code: ErrorCode, message: string): WorkerError {
    return new WorkerError(code, message, ErrorKind.RETRYABLE);
  }
}

/** Эвристика классификации «сырых» ошибок (сеть, 429, 5xx → retryable). */
/**
 * WorkerError по признакам, а не только instanceof: при нескольких копиях модуля
 * (пакеты воркспейса) instanceof не срабатывает — и фатальная ошибка платформы
 * считалась «неизвестной» и ретраилась.
 */
export function asWorkerError(err: unknown): WorkerError | null {
  if (err instanceof WorkerError) return err;
  if (err && typeof err === 'object' && (err as { name?: string }).name === 'WorkerError' && 'code' in err && 'kind' in err) {
    return err as WorkerError;
  }
  return null;
}

export function classifyError(err: unknown): ErrorKind {
  const we = asWorkerError(err);
  if (we) return we.kind;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (
    msg.includes('timeout') ||
    msg.includes('econn') ||
    msg.includes('network') ||
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('500')
  ) {
    return ErrorKind.RETRYABLE;
  }
  return ErrorKind.RETRYABLE; // по умолчанию даём шанс на ретрай
}
