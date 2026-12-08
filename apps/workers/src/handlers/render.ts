/**
 * worker-render / clip.render (ТЗ 6.4, проход 2): сведение видео с озвученной
 * дорожкой, вшитые субтитры ASS, хук-текст первые 3 с, loudnorm, превью.
 * Вариант → READY; когда все варианты клипа READY — клип → READY.
 */
import { join } from 'node:path';
import { prisma, transition } from '@content-move/db';
import { type WorkerContext, loadSettings } from '@content-move/queue';
import {
  ClipStatus,
  ClipVariantStatus,
  EntityType,
  ErrorCode,
  MusicMix,
  pickMusicTrack,
  WorkerError,
  type Language,
} from '@content-move/shared';
import { downloadFile, keys, render, uploadFile } from '@content-move/media';
import { getLlmProvider } from '@content-move/providers';
import { publisher } from '../runtime.js';
import { logger } from '../logger.js';

/**
 * Хук на языке версии: оператор пишет его на одном языке (обычно языке оригинала),
 * для другой языковой версии — перевод (LibreTranslate). Пустой хук — без надписи.
 */
async function hookForVariant(hook: string, lang: string): Promise<string | undefined> {
  if (!hook.trim()) return undefined;
  const hookLang = /[а-яё]/i.test(hook) ? 'ru' : 'en';
  if (hookLang === lang) return hook;
  return (await getLlmProvider().translate(hook, lang as Language).catch(() => hook)) || hook;
}

export async function handleRender(ctx: WorkerContext): Promise<void> {
  const variant = await prisma.clipVariant.findUnique({
    where: { id: ctx.msg.entityId },
    include: { clip: true },
  });
  if (!variant || !variant.dubAudioKey) throw WorkerError.fatal(ErrorCode.UNKNOWN, 'нет варианта/дорожки');
  if (variant.status === ClipVariantStatus.READY && variant.finalKey) return; // идемпотентность

  const settings = await loadSettings();
  // RENDERING — повтор после сбоя прошлой попытки: переход уже сделан.
  if (variant.status !== ClipVariantStatus.RENDERING) {
    await transition(EntityType.CLIP_VARIANT, variant.id, variant.status, ClipVariantStatus.RENDERING, {
      publisher,
    });
  }
  await ctx.progress('render', 10);

  const rawVideo = join(ctx.tmpDir, `cm-rv-${variant.id}.mp4`);
  const dubAudio = join(ctx.tmpDir, `cm-da-${variant.id}.wav`);
  const subs = join(ctx.tmpDir, `cm-subs-${variant.id}.ass`);
  const outFinal = join(ctx.tmpDir, `cm-final-${variant.id}.mp4`);
  const outThumb = join(ctx.tmpDir, `cm-thumb-${variant.id}.jpg`);

  // Фоновая музыка: явный трек клипа или авто по настроению (стабильно для клипа).
  const tracks = await prisma.musicTrack.findMany({ where: { enabled: true } });
  const track = pickMusicTrack(variant.clip.music, tracks, settings.music, variant.clipId);
  const replaceAudio = Boolean(track) && variant.clip.musicMix === MusicMix.REPLACE;
  // Монтаж «только музыка» — речи нет, субтитры не нужны.
  // Эдит склеен из кусков — слова транскрипта на шоты не ложатся, субтитры не накладываем.
  const isMontage = Boolean(variant.clip.montageTargetS);
  const withSubtitles = settings.clipping.subtitles && Boolean(variant.subtitlesKey) && !replaceAudio && !isMontage;
  const musicPath = join(ctx.tmpDir, `cm-music-${variant.id}`);

  await downloadFile(keys.rawClip(variant.clipId), rawVideo);
  await downloadFile(variant.dubAudioKey, dubAudio);
  if (withSubtitles) await downloadFile(variant.subtitlesKey!, subs);
  if (track?.fileKey) await downloadFile(track.fileKey, musicPath);

  await render({
    rawVideo,
    dubAudio,
    subtitlesPath: withSubtitles ? subs : undefined,
    hookText: settings.clipping.hookText ? await hookForVariant(variant.clip.hookText, variant.lang) : undefined,
    logoPath: settings.clipping.logoKey,
    outFinal,
    outThumbnail: outThumb,
    durationMs: variant.clip.endMs - variant.clip.startMs,
    music: track
      ? {
          path: musicPath,
          mix: replaceAudio ? 'replace' : 'duck',
          volumeDb: replaceAudio ? settings.music.replaceVolumeDb : settings.music.duckVolumeDb,
          fadeOutS: settings.music.fadeOutS,
        }
      : undefined,
    onProgress: (p) => void ctx.progress('render', 10 + Math.round(p * 0.8)),
  });

  const finalKey = keys.finalClip(variant.clipId, variant.lang);
  const thumbKey = keys.thumbnail(variant.clipId, variant.lang);
  await uploadFile(finalKey, outFinal, 'video/mp4');
  await uploadFile(thumbKey, outThumb, 'image/jpeg');
  await ctx.progress('upload', 95);

  await prisma.clipVariant.update({
    where: { id: variant.id },
    data: { finalKey, thumbnailKey: thumbKey, musicTrackId: track?.id ?? null },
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
