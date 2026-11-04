/**
 * worker-analyze (ТЗ 6.3): извлечение аудио, транскрипция с таймкодами слов,
 * детекция сцен/пиков, LLM-поиск моментов, привязка границ к словам/сценам,
 * создание клипов PROPOSED.
 */
import { join } from 'node:path';
import { prisma, transition } from '@content-move/db';
import { loadSettings, type WorkerContext } from '@content-move/queue';
import {
  ClipStatus,
  EntityType,
  ErrorCode,
  JobType,
  Queue,
  SourceStatus,
  WorkerError,
  type ClipMoment,
  type TranscriptResult,
  type Word,
} from '@content-move/shared';
import { downloadFile, extractAudio, detectScenes, keys } from '@content-move/media';
import { getLlmProvider, getSttProvider } from '@content-move/providers';
import { enqueue, publisher } from '../runtime.js';
import { logger } from '../logger.js';

const SNAP_MS = 500;

function allWords(t: TranscriptResult): Word[] {
  return t.segments.flatMap((s) => s.words);
}

/** Привязка границ к ближайшим границам слов (±500 мс), чтобы не резать слова. */
function snapToWords(startMs: number, endMs: number, words: Word[]): { startMs: number; endMs: number } {
  let s = startMs;
  let e = endMs;
  const nearStart = words.find((w) => Math.abs(w.startMs - startMs) <= SNAP_MS);
  if (nearStart) s = nearStart.startMs;
  const nearEnd = [...words].reverse().find((w) => Math.abs(w.endMs - endMs) <= SNAP_MS);
  if (nearEnd) e = nearEnd.endMs;
  return { startMs: s, endMs: Math.max(e, s + 1000) };
}

function removeOverlaps(moments: ClipMoment[]): ClipMoment[] {
  const sorted = [...moments].sort((a, b) => a.startMs - b.startMs);
  const result: ClipMoment[] = [];
  let lastEnd = -1;
  for (const m of sorted) {
    if (m.startMs >= lastEnd) {
      result.push(m);
      lastEnd = m.endMs;
    }
  }
  return result;
}

/** Транскрипция: TRANSCRIBING → (STT) → транскрипт в БД → ANALYZING. */
async function transcribeSource(
  ctx: WorkerContext,
  src: { id: string; status: SourceStatus },
  originalLocal: string,
  audioLocal: string,
): Promise<TranscriptResult> {
  // Повтор после сбоя в TRANSCRIBING — переход уже сделан.
  if (src.status !== SourceStatus.TRANSCRIBING) {
    await transition(EntityType.SOURCE, src.id, src.status, SourceStatus.TRANSCRIBING, { publisher });
  }
  await ctx.progress('extract-audio', 15);
  await extractAudio(originalLocal, audioLocal);
  await ctx.progress('transcribe', 35);

  const stt = getSttProvider();
  const transcript = await stt.transcribe(audioLocal);
  await prisma.transcript.upsert({
    where: { sourceVideoId: src.id },
    create: {
      sourceVideoId: src.id,
      language: String(transcript.language),
      provider: stt.name,
      segments: transcript as object,
    },
    update: { language: String(transcript.language), provider: stt.name, segments: transcript as object },
  });

  await transition(EntityType.SOURCE, src.id, SourceStatus.TRANSCRIBING, SourceStatus.ANALYZING, { publisher });
  return transcript;
}

export async function handleAnalyze(ctx: WorkerContext): Promise<void> {
  const src = await prisma.sourceVideo.findUnique({ where: { id: ctx.msg.entityId } });
  if (!src || !src.originalKey) throw WorkerError.fatal(ErrorCode.UNKNOWN, 'нет источника/файла');

  if (src.status === SourceStatus.CLIPS_PROPOSED) return; // идемпотентность: уже разобран

  const settings = await loadSettings();
  const originalLocal = join(ctx.tmpDir, `cm-src-${src.id}.mp4`);
  const audioLocal = join(ctx.tmpDir, `cm-aud-${src.id}.wav`);
  await downloadFile(src.originalKey, originalLocal);

  // Повтор после сбоя: в ANALYZING транскрипт уже сохранён — продолжаем с анализа;
  // в TRANSCRIBING — переход уже сделан, транскрибируем заново.
  const saved = src.status === SourceStatus.ANALYZING
    ? await prisma.transcript.findUnique({ where: { sourceVideoId: src.id } })
    : null;
  const transcript = saved
    ? (saved.segments as unknown as TranscriptResult)
    : await transcribeSource(ctx, src, originalLocal, audioLocal);

  // ── Анализ ──
  await ctx.progress('scenes', 55);
  const scenes = await detectScenes(originalLocal, src.durationS);
  const words = allWords(transcript);
  const hasSpeech = words.length > 0;

  await ctx.progress('llm-moments', 70);
  let moments: ClipMoment[];
  if (hasSpeech) {
    const llm = getLlmProvider();
    moments = await llm.findMoments({
      segments: transcript.segments,
      scenes,
      clipMinS: settings.clipping.clipMinSeconds,
      clipMaxS: settings.clipping.clipMaxSeconds,
      clipsPerVideo: settings.clipping.clipsPerVideo,
      durationS: src.durationS,
    });
  } else {
    // Фолбэк для видео без речи — по пикам громкости и сценам (ТЗ 6.3).
    const len = ((settings.clipping.clipMinSeconds + settings.clipping.clipMaxSeconds) / 2) * 1000;
    moments = scenes
      .filter((s) => s.kind === 'loud_peak')
      .slice(0, settings.clipping.clipsPerVideo)
      .map((s, i) => ({
        startMs: Math.max(0, s.tMs - len / 2),
        endMs: Math.min(src.durationS * 1000, s.tMs + len / 2),
        title: `Момент ${i + 1}`,
        hookText: 'Смотри до конца',
        reason: 'Пик громкости',
        score: 70,
      }));
  }

  // Постобработка: привязка к словам, удаление пересечений, отсев по min_ai_score.
  let processed = moments
    .map((m) => {
      const snapped = hasSpeech ? snapToWords(m.startMs, m.endMs, words) : m;
      return { ...m, ...snapped };
    })
    .filter((m) => m.score >= settings.clipping.minAiScore);
  processed = removeOverlaps(processed);

  await ctx.progress('create-clips', 90);
  const autoApprove = settings.automation.autoApproveClips;
  await prisma.$transaction(async (tx) => {
    for (const m of processed) {
      const clip = await tx.clip.create({
        data: {
          sourceVideoId: src.id,
          startMs: m.startMs,
          endMs: m.endMs,
          title: m.title,
          hookText: m.hookText,
          aiScore: m.score,
          aiReason: m.reason,
          cropMode: settings.clipping.cropMode,
          status: autoApprove ? ClipStatus.APPROVED : ClipStatus.PROPOSED,
        },
      });
      if (autoApprove) {
        await enqueue(tx, Queue.CLIP_CUT, JobType.CUT, 'clip', clip.id);
      }
    }
  });

  await transition(EntityType.SOURCE, src.id, SourceStatus.ANALYZING, SourceStatus.CLIPS_PROPOSED, {
    publisher,
  });
  await ctx.progress('done', 100, `клипов: ${processed.length}`);
  logger.info({ sourceId: src.id, clips: processed.length }, 'analyze завершён');
}
