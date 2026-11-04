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
  pickMusicTrack,
  planMontage,
  Queue,
  shotLengthMs,
  WorkerError,
  type Segment,
  type SourceAnalysis,
} from '@content-move/shared';
import { analyzeDynamics, cutAndCrop, cutMontage, downloadFile, keys, uploadFile } from '@content-move/media';
import { enqueue, publisher } from '../runtime.js';

function boundsHash(clipId: string, lang: string, mode: string, startMs: number, endMs: number, segments?: Segment[] | null): string {
  const shots = segments ? JSON.stringify(segments) : '';
  return createHash('sha1').update(`${clipId}:${lang}:${mode}:${startMs}:${endMs}:${shots}`).digest('hex');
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

  let segments = (clip.segments as Segment[] | null) ?? null;
  if (clip.montageTargetS) {
    // Эдит: шоты по анализу динамики источника (кэшируется у источника).
    if (!segments || segments.length === 0) {
      let analysis = clip.source.analysis as SourceAnalysis | null;
      if (!analysis) {
        await ctx.progress('analyze-dynamics', 15);
        analysis = await analyzeDynamics(originalLocal);
        await prisma.sourceVideo.update({ where: { id: clip.source.id }, data: { analysis: analysis as object } });
      }
      // Длина шота — по темпу трека, который ляжет на эдит (склейки в бит).
      const tracks = await prisma.musicTrack.findMany({ where: { enabled: true } });
      const track = pickMusicTrack(clip.music, tracks, settings.music, clip.id);
      const shotMs = shotLengthMs(track?.bpm);
      segments = planMontage(analysis, (clip.source.durationS ?? 0) * 1000, clip.montageTargetS * 1000, shotMs);
      if (segments.length === 0) throw WorkerError.fatal(ErrorCode.UNKNOWN, 'Не нашлось динамичных моментов для эдита');
      const totalMs = segments.reduce((sum, x) => sum + (x.endMs - x.startMs), 0);
      // Длительность эдита — сумма шотов; startMs/endMs у эдита = 0..длина.
      await prisma.clip.update({ where: { id: clip.id }, data: { segments: segments as unknown as object, startMs: 0, endMs: totalMs } });
      clip.startMs = 0;
      clip.endMs = totalMs;
    }
    await cutMontage({
      input: originalLocal,
      segments,
      cropMode: clip.cropMode,
      outVideo: rawVideo,
      outAudio: rawAudio,
      onProgress: (p) => void ctx.progress('cut', 20 + Math.round(p * 0.5)),
    });
  } else {
    await cutAndCrop({
      input: originalLocal,
      startMs: clip.startMs,
      endMs: clip.endMs,
      cropMode: clip.cropMode,
      outVideo: rawVideo,
      outAudio: rawAudio,
      onProgress: (p) => void ctx.progress('cut', 10 + Math.round(p * 0.6)),
    });
  }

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
      const hash = boundsHash(clip.id, lang, settings.dubbing.mode, clip.startMs, clip.endMs, segments);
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
