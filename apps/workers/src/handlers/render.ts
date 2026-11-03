/**
 * worker-render / clip.render (ТЗ 6.4, проход 2): сведение видео с озвученной
 * дорожкой, вшитые субтитры ASS, хук-текст первые 3 с, loudnorm, превью.
 * Вариант → READY; когда все варианты клипа READY — клип → READY.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prisma, transition } from '@content-move/db';
import { type WorkerContext, loadSettings } from '@content-move/queue';
import {
  ClipStatus,
  ClipVariantStatus,
  EntityType,
  ErrorCode,
  WorkerError,
} from '@content-move/shared';
import { downloadFile, keys, render, uploadFile } from '@content-move/media';
import { publisher } from '../runtime.js';
import { logger } from '../logger.js';

export async function handleRender(ctx: WorkerContext): Promise<void> {
  const variant = await prisma.clipVariant.findUnique({
    where: { id: ctx.msg.entityId },
    include: { clip: true },
  });
  if (!variant || !variant.dubAudioKey) throw WorkerError.fatal(ErrorCode.UNKNOWN, 'нет варианта/дорожки');
  if (variant.status === ClipVariantStatus.READY && variant.finalKey) return; // идемпотентность

  const settings = await loadSettings();
  await transition(EntityType.CLIP_VARIANT, variant.id, variant.status, ClipVariantStatus.RENDERING, {
    publisher,
  });
  await ctx.progress('render', 10);

  const rawVideo = join(tmpdir(), `cm-rv-${variant.id}.mp4`);
  const dubAudio = join(tmpdir(), `cm-da-${variant.id}.wav`);
  const subs = join(tmpdir(), `cm-subs-${variant.id}.ass`);
  const outFinal = join(tmpdir(), `cm-final-${variant.id}.mp4`);
  const outThumb = join(tmpdir(), `cm-thumb-${variant.id}.jpg`);

  await downloadFile(keys.rawClip(variant.clipId), rawVideo);
  await downloadFile(variant.dubAudioKey, dubAudio);
  if (settings.clipping.subtitles && variant.subtitlesKey) {
    await downloadFile(variant.subtitlesKey, subs);
  }

  await render({
    rawVideo,
    dubAudio,
    subtitlesPath: settings.clipping.subtitles && variant.subtitlesKey ? subs : undefined,
    hookText: settings.clipping.hookText ? variant.clip.hookText : undefined,
    logoPath: settings.clipping.logoKey,
    outFinal,
    outThumbnail: outThumb,
    durationMs: variant.clip.endMs - variant.clip.startMs,
    onProgress: (p) => void ctx.progress('render', 10 + Math.round(p * 0.8)),
  });

  const finalKey = keys.finalClip(variant.clipId, variant.lang);
  const thumbKey = keys.thumbnail(variant.clipId, variant.lang);
  await uploadFile(finalKey, outFinal, 'video/mp4');
  await uploadFile(thumbKey, outThumb, 'image/jpeg');
  await ctx.progress('upload', 95);

  await prisma.clipVariant.update({
    where: { id: variant.id },
    data: { finalKey, thumbnailKey: thumbKey },
  });
  await transition(EntityType.CLIP_VARIANT, variant.id, ClipVariantStatus.RENDERING, ClipVariantStatus.READY, {
    publisher,
  });

  // Если все варианты клипа готовы — клип READY (автоплан сделает публикации).
  const variants = await prisma.clipVariant.findMany({ where: { clipId: variant.clipId } });
  const allReady = variants.every((v) => v.status === ClipVariantStatus.READY);
  if (allReady && variant.clip.status === ClipStatus.DUBBING) {
    await transition(EntityType.CLIP, variant.clipId, ClipStatus.DUBBING, ClipStatus.RENDERING, {
      publisher,
    });
    await transition(EntityType.CLIP, variant.clipId, ClipStatus.RENDERING, ClipStatus.READY, {
      publisher,
    });
    logger.info({ clipId: variant.clipId }, 'клип готов (все варианты READY)');
  }
  await ctx.progress('done', 100);
}
