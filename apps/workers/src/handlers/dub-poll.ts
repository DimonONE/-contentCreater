/**
 * worker-dub / clip.dub.poll (ТЗ 6.5): опрос статуса дубляжа с задержкой.
 * Не держит воркер: пока статус processing — задача перепубликуется в dub.poll
 * через очередь задержки. По готовности — скачивание дорожки и SRT → субтитры.
 */
import { prisma } from '@content-move/db';
import { addElevenlabsBudget, publishRetry, type WorkerContext } from '@content-move/queue';
import {
  ClipVariantStatus,
  ErrorCode,
  JobType,
  Queue,
  RetryQueue,
  WorkerError,
} from '@content-move/shared';
import { buildAss, keys, parseSrtToWords, uploadBuffer, uploadFile } from '@content-move/media';
import { getDubProvider } from '@content-move/providers';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { enqueue } from '../runtime.js';

const MAX_POLLS = 40;

export async function handleDubPoll(ctx: WorkerContext): Promise<void> {
  const variant = await prisma.clipVariant.findUnique({ where: { id: ctx.msg.entityId } });
  if (!variant || !variant.providerJobId) throw WorkerError.fatal(ErrorCode.UNKNOWN, 'нет job дубляжа');
  if (variant.status === ClipVariantStatus.READY || variant.dubAudioKey) return; // уже готово

  const pollAttempt = Number(ctx.msg.payload.pollAttempt ?? 0);
  if (pollAttempt > MAX_POLLS) throw WorkerError.fatal(ErrorCode.DUB_FAILED, 'превышено число опросов');

  const dub = getDubProvider();
  const outAudio = join(tmpdir(), `cm-dub-${variant.id}.wav`);
  const result = await dub.pollDubbing(variant.providerJobId, outAudio);

  if (result.state === 'failed') {
    throw WorkerError.fatal(ErrorCode.DUB_FAILED, result.error ?? 'dubbing failed');
  }

  if (result.state === 'processing') {
    // Перепубликуем задачу опроса с задержкой (через retry-очередь).
    await publishRetry(RetryQueue.S30, Queue.CLIP_DUB_POLL, {
      jobId: randomUUID(),
      type: JobType.DUB_POLL,
      entityType: 'clip_variant',
      entityId: variant.id,
      attempt: 0,
      traceId: ctx.msg.traceId,
      payload: { pollAttempt: pollAttempt + 1 },
      createdAt: new Date().toISOString(),
    });
    await ctx.progress('dubbing', Math.min(90, 60 + pollAttempt));
    return;
  }

  // done
  const audioKey = keys.dubAudio(variant.clipId, variant.lang);
  await uploadFile(audioKey, result.audioPath!, 'audio/wav');

  let subsKey: string | undefined;
  if (result.srt) {
    const words = parseSrtToWords(result.srt);
    const ass = buildAss(words, { fontSize: 72 });
    subsKey = keys.subtitles(variant.clipId, variant.lang);
    await uploadBuffer(subsKey, Buffer.from(ass, 'utf8'), 'text/plain');
  }

  if (result.costUnits) await addElevenlabsBudget(result.costUnits, new Date().toISOString().slice(0, 7));

  await prisma.clipVariant.update({
    where: { id: variant.id },
    data: { dubAudioKey: audioKey, subtitlesKey: subsKey, costUnits: result.costUnits ?? 0 },
  });
  await prisma.$transaction(async (tx) => {
    await enqueue(tx, Queue.CLIP_RENDER, JobType.RENDER, 'clip_variant', variant.id);
  });
  await ctx.progress('dubbed', 100);
}
