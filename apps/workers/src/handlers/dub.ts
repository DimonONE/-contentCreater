/**
 * worker-dub (ТЗ 6.5): перевод и озвучка.
 *  - режим dubbing: ElevenLabs Dubbing API; опрос в clip.dub.poll с задержкой;
 *  - режим voiceover: перевод LLM → TTS;
 *  - если язык варианта совпадает с языком оригинала — озвучка не нужна,
 *    остаётся исходная дорожка (только субтитры + хук);
 *  - кэш по (clip_id, lang, mode, hash(границ)) — перерендер без смены границ
 *    не платит за озвучку заново;
 *  - месячный бюджет и лимит параллельности — через Redis.
 */
import { join } from 'node:path';
import { prisma, transition } from '@content-move/db';
import {
  addElevenlabsBudget,
  getElevenlabsBudget,
  loadSettings,
  publishEvent,
  type WorkerContext,
} from '@content-move/queue';
import {
  ClipVariantStatus,
  DubMode,
  EntityType,
  ErrorCode,
  EventType,
  JobType,
  Language,
  Queue,
  WorkerError,
} from '@content-move/shared';
import { buildAss, downloadFile, keys, uploadBuffer } from '@content-move/media';
import { getDubProvider, getLlmProvider } from '@content-move/providers';
import { enqueue, publisher } from '../runtime.js';

function month(): string {
  return new Date().toISOString().slice(0, 7);
}

export async function handleDub(ctx: WorkerContext): Promise<void> {
  const variant = await prisma.clipVariant.findUnique({
    where: { id: ctx.msg.entityId },
    include: { clip: { include: { source: { include: { transcript: true } } } } },
  });
  if (!variant) throw WorkerError.fatal(ErrorCode.UNKNOWN, 'вариант не найден');

  const settings = await loadSettings();
  const origLang = String(ctx.msg.payload.origLang ?? 'en');

  // Кэш: границы не менялись и дорожка уже есть → сразу в рендер
  // (cut сбрасывает ключи при смене границ). Переход через DUBBING обязателен:
  // рендер ждёт DUBBING → RENDERING.
  if (variant.dubAudioKey && variant.subtitlesKey) {
    if (variant.status !== ClipVariantStatus.DUBBING) {
      await transition(EntityType.CLIP_VARIANT, variant.id, variant.status, ClipVariantStatus.DUBBING, { publisher });
    }
    await enqueueRender(variant.id);
    await ctx.progress('cache-hit', 100);
    return;
  }

  await transition(EntityType.CLIP_VARIANT, variant.id, variant.status, ClipVariantStatus.DUBBING, {
    publisher,
  });

  // Язык варианта совпадает с оригиналом или режим «оригинал» — озвучка не нужна (ТЗ 6.5):
  // исходная дорожка + субтитры из транскрипта.
  if (variant.lang === origLang || variant.dubMode === DubMode.ORIGINAL) {
    await ctx.progress('subtitles-only', 40);
    // Язык оригинала — пословно из транскрипта; другой язык — переведённые реплики
    // (исходная дорожка + субтитры на языке версии).
    const subsKey =
      variant.lang === origLang
        ? await buildSubtitlesFromTranscript(variant)
        : await buildTranslatedSubtitles(variant, variant.lang as Language);
    await prisma.clipVariant.update({
      where: { id: variant.id },
      data: { dubAudioKey: keys.rawAudio(variant.clipId), subtitlesKey: subsKey, costUnits: 0 },
    });
    await enqueueRender(variant.id);
    await ctx.progress('done', 100);
    return;
  }

  // Проверка месячного бюджета ElevenLabs.
  const used = await getElevenlabsBudget(month());
  if (used >= settings.dubbing.monthlyBudgetMinutes) {
    await publishEvent({
      type: EventType.ALERT,
      severity: 'critical',
      code: ErrorCode.BUDGET_EXCEEDED,
      message: 'Месячный бюджет ElevenLabs исчерпан — озвучка на паузе',
    });
    throw WorkerError.retryable(ErrorCode.BUDGET_EXCEEDED, 'Бюджет ElevenLabs исчерпан');
  }

  const dub = getDubProvider();
  const lang = variant.lang as Language;

  if (variant.dubMode === DubMode.VOICEOVER) {
    await ctx.progress('voiceover', 50);
    const outAudio = join(ctx.tmpDir, `cm-vo-${variant.id}.wav`);
    // Озвучиваем реальные реплики клипа (перевод → TTS), фолбэк — заголовок.
    const clipText = clipTranscriptText(variant) || variant.clip.title;
    const spoken = await getLlmProvider().translate(clipText, lang);
    const { costUnits } = await dub.synthesizeVoiceover({
      text: spoken || variant.clip.title,
      voiceId: settings.dubbing.voiceoverVoiceId,
      targetLang: lang,
      outAudioPath: outAudio,
    });
    const { readFile } = await import('node:fs/promises');
    const audioKey = keys.dubAudio(variant.clipId, variant.lang);
    await uploadBuffer(audioKey, await readFile(outAudio), 'audio/wav');
    const subsKey = await buildTranslatedSubtitles(variant, lang);
    await addElevenlabsBudget(costUnits, month());
    await prisma.clipVariant.update({
      where: { id: variant.id },
      data: { dubAudioKey: audioKey, subtitlesKey: subsKey, costUnits },
    });
    await enqueueRender(variant.id);
    await ctx.progress('done', 100);
    return;
  }

  // Режим dubbing: запускаем и отдаём опрос отдельной задаче (не держим воркер).
  await ctx.progress('start-dubbing', 30);
  const rawLocal = join(ctx.tmpDir, `cm-dubsrc-${variant.id}.mp4`);
  await downloadFile(keys.rawClip(variant.clipId), rawLocal);
  const job = await dub.startDubbing({ inputVideoPath: rawLocal, targetLang: lang, numSpeakers: 0 });
  await prisma.clipVariant.update({ where: { id: variant.id }, data: { providerJobId: job.providerJobId } });
  await prisma.$transaction(async (tx) => {
    await enqueue(tx, Queue.CLIP_DUB_POLL, JobType.DUB_POLL, 'clip_variant', variant.id, {
      pollAttempt: 0,
    });
  });
  await ctx.progress('polling', 60);
}

/** Текст реплик клипа из транскрипта источника (слова в границах клипа). */
function clipTranscriptText(variant: {
  clip: { startMs: number; endMs: number; source: { transcript: { segments: unknown } | null } };
}): string {
  const t = variant.clip.source.transcript?.segments as
    | { segments: { words: { text: string; startMs: number; endMs: number }[] }[] }
    | undefined;
  return (t?.segments ?? [])
    .flatMap((s) => s.words)
    .filter((w) => w.endMs > variant.clip.startMs && w.startMs < variant.clip.endMs)
    .map((w) => w.text)
    .join(' ')
    .trim();
}

async function buildSubtitlesFromTranscript(variant: {
  id: string;
  clipId: string;
  lang: string;
  clip: { startMs: number; endMs: number; source: { transcript: { segments: unknown } | null } };
}): Promise<string> {
  const t = variant.clip.source.transcript?.segments as
    | { segments: { words: { text: string; startMs: number; endMs: number }[] }[] }
    | undefined;
  const words = (t?.segments ?? [])
    .flatMap((s) => s.words)
    .filter((w) => w.endMs > variant.clip.startMs && w.startMs < variant.clip.endMs);
  const ass = buildAss(words, { fontSize: 72 }, variant.clip.startMs);
  const key = keys.subtitles(variant.clipId, variant.lang);
  await uploadBuffer(key, Buffer.from(ass, 'utf8'), 'text/plain');
  return key;
}

type VariantWithTranscript = {
  id: string;
  clipId: string;
  lang: string;
  clip: { startMs: number; endMs: number; source: { transcript: { segments: unknown } | null } };
};

/**
 * Субтитры на языке версии: каждая реплика оригинала в границах клипа переводится
 * (LibreTranslate), слова перевода равномерно раскладываются по времени реплики —
 * так переводные субтитры идут синхронно с речью в кадре и в том же стиле.
 */
async function buildTranslatedSubtitles(variant: VariantWithTranscript, lang: Language): Promise<string> {
  const t = variant.clip.source.transcript?.segments as
    | { segments: { startMs: number; endMs: number; text: string }[] }
    | undefined;
  const { startMs, endMs } = variant.clip;
  // Только реплики, которые хотя бы наполовину внутри клипа — обрывки на краях не втискиваем.
  const segments = (t?.segments ?? []).filter((s) => {
    const overlap = Math.min(s.endMs, endMs) - Math.max(s.startMs, startMs);
    return s.text.trim() && overlap > 0 && overlap >= (s.endMs - s.startMs) / 2;
  });
  const llm = getLlmProvider();
  const words: { text: string; startMs: number; endMs: number }[] = [];
  for (const s of segments) {
    const from = Math.max(s.startMs, startMs);
    const to = Math.min(s.endMs, endMs);
    const translated = (await llm.translate(s.text, lang)).split(/\s+/).filter(Boolean);
    const step = (to - from) / Math.max(1, translated.length);
    translated.forEach((w, i) => words.push({ text: w, startMs: Math.round(from + i * step), endMs: Math.round(from + (i + 1) * step) }));
  }
  const ass = buildAss(words, { fontSize: 72 }, startMs);
  const key = keys.subtitles(variant.clipId, variant.lang);
  await uploadBuffer(key, Buffer.from(ass, 'utf8'), 'text/plain');
  return key;
}

async function enqueueRender(variantId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await enqueue(tx, Queue.CLIP_RENDER, JobType.RENDER, 'clip_variant', variantId);
  });
}
