/**
 * worker-render / clip.cut (ТЗ 6.4, проход 1): точная нарезка с перекодированием
 * и кадрированием 9:16. Создаёт языковые варианты (ru, en) и ставит задачи дубляжа.
 */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { prisma, transition } from '@content-move/db';
import { loadSettings, type WorkerContext } from '@content-move/queue';
import {
  ClipStatus,
  ClipVariantStatus,
  DubMode,
  EntityType,
  ErrorCode,
  JobType,
  Queue,
  WorkerError,
} from '@content-move/shared';
import { cutAndCrop, downloadFile, keys, uploadFile } from '@content-move/media';
import { enqueue, publisher } from '../runtime.js';

function boundsHash(clipId: string, lang: string, mode: string, startMs: number, endMs: number): string {
  return createHash('sha1').update(`${clipId}:${lang}:${mode}:${startMs}:${endMs}`).digest('hex');
}

export async function handleCut(ctx: WorkerContext): Promise<void> {
  const clip = await prisma.clip.findUnique({
    where: { id: ctx.msg.entityId },
    include: { source: { include: { transcript: true } } },
  });
  if (!clip || !clip.source.originalKey) throw WorkerError.fatal(ErrorCode.UNKNOWN, 'нет клипа/файла');

  // CUTTING — прошлая попытка умерла посреди нарезки: продолжаем, а не выходим молча.
  const resumable: ClipStatus[] = [ClipStatus.APPROVED, ClipStatus.FAILED, ClipStatus.READY, ClipStatus.CUTTING];
  if (!resumable.includes(clip.status)) return; // идемпотентность

  const settings = await loadSettings();
  if (clip.status !== ClipStatus.CUTTING) {
    await transition(EntityType.CLIP, clip.id, clip.status, ClipStatus.CUTTING, { publisher });
  }
  await ctx.progress('cut', 10);

  const originalLocal = join(ctx.tmpDir, `cm-cut-src-${clip.id}.mp4`);
  const rawVideo = join(ctx.tmpDir, `cm-raw-${clip.id}.mp4`);
  const rawAudio = join(ctx.tmpDir, `cm-raw-${clip.id}.wav`);
  await downloadFile(clip.source.originalKey, originalLocal);

  await cutAndCrop({
    input: originalLocal,
    startMs: clip.startMs,
    endMs: clip.endMs,
    cropMode: clip.cropMode,
    outVideo: rawVideo,
    outAudio: rawAudio,
    onProgress: (p) => void ctx.progress('cut', 10 + Math.round(p * 0.6)),
  });

  const rawKey = keys.rawClip(clip.id);
  const rawAudioKey = keys.rawAudio(clip.id);
  await uploadFile(rawKey, rawVideo, 'video/mp4');
  await uploadFile(rawAudioKey, rawAudio, 'audio/wav');
  await ctx.progress('variants', 85);

  // Определяем язык оригинала из транскрипта.
  const origLang = (clip.source.transcript?.language ?? 'en').toLowerCase().startsWith('ru') ? 'ru' : 'en';

  await prisma.$transaction(async (tx) => {
    await tx.clip.update({ where: { id: clip.id }, data: { rawKey, rawAudioKey } });

    for (const lang of settings.dubbing.targetLanguages) {
      const hash = boundsHash(clip.id, lang, settings.dubbing.mode, clip.startMs, clip.endMs);
      const existing = await tx.clipVariant.findUnique({ where: { clipId_lang: { clipId: clip.id, lang } } });
      // Границы/режим изменились — кэш озвучки и субтитров недействителен (ТЗ 9).
      const invalidate =
        existing && existing.boundsHash !== hash
          ? { dubAudioKey: null, subtitlesKey: null, providerJobId: null, dubMode: settings.dubbing.mode }
          : {};
      const variant = await tx.clipVariant.upsert({
        where: { clipId_lang: { clipId: clip.id, lang } },
        create: {
          clipId: clip.id,
          lang,
          dubMode: settings.dubbing.mode,
          status: ClipVariantStatus.PENDING,
          boundsHash: hash,
        },
        update: {
          status: ClipVariantStatus.PENDING,
          boundsHash: hash,
          ...invalidate,
        },
      });
      // Задача дубляжа (handler сам решит: озвучка или только субтитры, если язык совпал).
      await enqueue(tx, Queue.CLIP_DUB, JobType.DUB, 'clip_variant', variant.id, {
        origLang,
      });
    }
  });

  await transition(EntityType.CLIP, clip.id, ClipStatus.CUTTING, ClipStatus.DUBBING, { publisher });
  await ctx.progress('done', 100);
}
