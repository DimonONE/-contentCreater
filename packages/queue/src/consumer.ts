import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
/**
 * Рантайм воркера (ТЗ 7.1):
 *  - ручной ack только после коммита статуса в БД;
 *  - идемпотентность через Redis-лок lock:{entityType}:{entityId};
 *  - ретраи retryable-ошибок через retry.30s/2m/10m, fatal — сразу в dead;
 *  - после max_attempts — pipeline.dead + сущность → FAILED (решает handler);
 *  - graceful shutdown по SIGTERM.
 */
import type { ConsumeMessage } from 'amqplib';
import {
  classifyError,
  ErrorKind,
  jobMessageSchema,
  retryQueueForAttempt,
  WorkerError,
  type JobMessage,
  asWorkerError,
} from '@content-move/shared';
import { getChannel, publishDead, publishRetry } from './rabbit.js';
import { getRedis, withEntityLock } from './redis.js';

export interface WorkerContext {
  msg: JobMessage;
  workerId: string;
  /** Обновить прогресс (пишется в Redis и уходит событием). */
  progress: (step: string, percent: number, message?: string) => Promise<void>;
  /**
   * Временная папка задачи — удаляется после обработки (успех или ошибка).
   * Все временные файлы обработчиков — только здесь, иначе исходники по гигабайту
   * копятся в /tmp и забивают диск.
   */
  tmpDir: string;
}

export type JobHandler = (ctx: WorkerContext) => Promise<void>;

export interface ConsumeOptions {
  queue: string;
  prefetch: number;
  maxAttempts: number;
  workerId: string;
  handler: JobHandler;
  /** Вызывается, когда задача окончательно падает (fatal или исчерпаны попытки). */
  onDead?: (msg: JobMessage, error: Error) => Promise<void>;
  /** Публикатор события прогресса/ошибки. */
  onProgress?: (e: {
    jobId: string;
    entityId: string;
    step: string;
    percent: number;
    message?: string;
  }) => Promise<void>;
  onFailed?: (e: {
    jobId: string;
    entityId: string;
    errorCode: string;
    message: string;
    attempt: number;
    willRetry: boolean;
  }) => Promise<void>;
}

let shuttingDown = false;
let inFlight = 0;

export async function startConsumer(opts: ConsumeOptions): Promise<void> {
  const ch = await getChannel();
  await ch.prefetch(opts.prefetch);

  const onMessage = async (raw: ConsumeMessage | null): Promise<void> => {
    if (!raw) return;
    if (shuttingDown) {
      ch.nack(raw, false, true); // вернуть в очередь, мы останавливаемся
      return;
    }
    inFlight += 1;
    let msg: JobMessage;
    try {
      msg = jobMessageSchema.parse(JSON.parse(raw.content.toString()));
    } catch {
      ch.nack(raw, false, false); // невалидное сообщение — в dead
      inFlight -= 1;
      return;
    }

    const tmpDir = await mkdtemp(join(tmpdir(), `cm-job-${msg.type}-`));
    const ctx: WorkerContext = {
      msg,
      tmpDir,
      workerId: opts.workerId,
      progress: async (step, percent, message) => {
        await getRedis()
          .hset(`progress:${msg.jobId}`, { step, percent: String(percent) })
          .catch(() => undefined);
        await opts.onProgress?.({ jobId: msg.jobId, entityId: msg.entityId, step, percent, message });
      },
    };

    try {
      // Идемпотентность: эксклюзивная обработка сущности.
      const ran = await withEntityLock(msg.entityType, msg.entityId, 5 * 60_000, async () => {
        await opts.handler(ctx);
        return true;
      });
      if (ran === null) {
        // Сущность занята другим воркером — не теряем сообщение, вернём позже.
        ch.nack(raw, false, true);
      } else {
        ch.ack(raw); // ack только после успешного коммита в handler
      }
    } catch (err) {
      await handleError(opts, ch, raw, msg, err);
    } finally {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
      inFlight -= 1;
    }
  };

  await ch.consume(opts.queue, (m) => void onMessage(m), { noAck: false });
  installShutdown();
}

async function handleError(
  opts: ConsumeOptions,
  ch: Awaited<ReturnType<typeof getChannel>>,
  raw: ConsumeMessage,
  msg: JobMessage,
  err: unknown,
): Promise<void> {
  const error = err instanceof Error ? err : new Error(String(err));
  const kind = classifyError(err);
  const errorCode = asWorkerError(err)?.code ?? 'UNKNOWN';
  const nextAttempt = msg.attempt + 1;
  const willRetry = kind === ErrorKind.RETRYABLE && nextAttempt < opts.maxAttempts;

  await opts.onFailed?.({
    jobId: msg.jobId,
    entityId: msg.entityId,
    errorCode,
    message: error.message,
    attempt: msg.attempt,
    willRetry,
  });

  if (willRetry) {
    const rq = retryQueueForAttempt(nextAttempt);
    await publishRetry(rq, opts.queue, { ...msg, attempt: nextAttempt });
    ch.ack(raw); // исходное снято, копия ушла в retry
  } else {
    await publishDead(opts.queue, { ...msg, attempt: nextAttempt });
    await opts.onDead?.(msg, error);
    ch.ack(raw);
  }
}

function installShutdown(): void {
  const handler = async (): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    const deadline = Date.now() + 25_000;
    while (inFlight > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
    }
    process.exit(0);
  };
  process.once('SIGTERM', () => void handler());
  process.once('SIGINT', () => void handler());
}
