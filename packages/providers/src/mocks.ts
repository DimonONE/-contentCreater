/**
 * Mock-реализации всех провайдеров (ТЗ 11: MOCK_PROVIDERS=true).
 * Детерминированные, без обращений к внешним сервисам — полный прогон в CI.
 */
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  Language,
  Platform,
  type CandidateVideo,
  type ChannelInput,
  type ClipMoment,
  type TranscriptResult,
} from '@content-move/shared';
import type {
  CreatorInfo,
  DiscoveryContext,
  DiscoveryProvider,
  DiscoveryRuleInput,
  Downloader,
  DubJob,
  DubPollResult,
  DubProvider,
  GeneratedMeta,
  LlmProvider,
  MomentRequest,
  Publisher,
  PublishInput,
  ResolvedChannel,
  SttProvider,
} from './types.js';

async function touch(path: string, content = 'mock'): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

/**
 * MOCK_MEDIA=false: mock-провайдеры отдают настоящие медиафайлы, сгенерированные ffmpeg,
 * чтобы нарезка и рендер работали по-настоящему и результат можно было посмотреть.
 * По умолчанию MOCK_MEDIA = MOCK_PROVIDERS (текстовые заглушки, быстрый прогон в CI).
 */
const realMedia = (): boolean => (process.env.MOCK_MEDIA ?? process.env.MOCK_PROVIDERS) !== 'true';

// Длина синтетического исходника совпадает с mock-транскриптом (MockSttProvider).
const MOCK_SOURCE_S = 600;
// Синтетическая «озвучка» с запасом: рендер обрезает её по длине клипа.
const MOCK_DUB_S = 120;

function ffmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.env.FFMPEG_PATH ?? 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
    let stderr = '';
    proc.stderr.on('data', (b: Buffer) => (stderr += b.toString()));
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}: ${stderr.slice(-500)}`))));
  });
}

/** Тестовая таблица со счётчиком кадров и сигналом — точность нарезки видна на глаз. */
async function synthVideo(path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await ffmpeg([
    '-f', 'lavfi', '-i', `testsrc=size=1280x720:rate=25:duration=${MOCK_SOURCE_S}`,
    '-f', 'lavfi', '-i', `sine=frequency=220:beep_factor=4:duration=${MOCK_SOURCE_S}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k', '-shortest', path,
  ]);
}

async function synthTone(path: string, frequency: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await ffmpeg(['-f', 'lavfi', '-i', `sine=frequency=${frequency}:beep_factor=2:duration=${MOCK_DUB_S}`, '-ac', '1', '-ar', '22050', path]);
}

function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export class MockDiscoveryProvider implements DiscoveryProvider {
  readonly name = 'mock';

  async search(rule: DiscoveryRuleInput, ctx: DiscoveryContext): Promise<CandidateVideo[]> {
    // Имитируем расход квоты: search.list = 100, белый список — 1 за канал.
    await ctx.spendQuota(rule.channelIds ? Math.max(1, rule.channelIds.length) : 100);
    const platform = rule.platform === 'TIKTOK' ? Platform.TIKTOK : Platform.YOUTUBE;
    const now = Date.now();
    // Белый список: по 2 видео с каждого канала; иначе — 5 «вирусных» по ключевым словам.
    const slots = rule.channelIds
      ? rule.channelIds.flatMap((ch) => [0, 1].map((i) => ({ ch, i, key: `${ch}-${i}` })))
      : Array.from({ length: 5 }, (_, i) => ({ ch: null as string | null, i, key: `${rule.keywords.join()}-${i}` }));
    return slots.map(({ ch, i, key }) => {
      const seed = hashString(key);
      const views = rule.minViews + (seed % 500_000_000);
      const ageDays = 1 + (seed % rule.maxAgeDays);
      return {
        platform,
        externalId: `mock-${platform}-${seed}`,
        url: `https://example.com/${platform.toLowerCase()}/${seed}`,
        title: ch ? `Новое видео ${i + 1} от ${ch}` : `Вирусное видео ${i + 1}: ${rule.keywords[0] ?? 'clip'}`,
        channelName: ch ?? `Channel ${seed % 100}`,
        channelId: ch ?? `ch-${seed % 100}`,
        views,
        likes: Math.round(views * 0.03),
        comments: Math.round(views * 0.002),
        durationS: Math.max(rule.minDurationS, 120 + (seed % 600)),
        publishedAt: new Date(now - ageDays * 86_400_000).toISOString(),
        isCreativeCommons: rule.licenseFilter === 'creativeCommon',
        hasSpeech: true,
        thumbnailUrl: `https://example.com/thumb/${seed}.jpg`,
      } satisfies CandidateVideo;
    });
  }

  async resolveChannel(input: ChannelInput): Promise<ResolvedChannel | null> {
    // Детерминированно: @handle → тот же идентификатор, без внешних запросов.
    return { channelId: input.value, channelName: input.kind === 'handle' ? `@${input.value}` : input.value };
  }

  async resolveUrl(url: string): Promise<CandidateVideo | null> {
    const seed = hashString(url);
    const platform = url.includes('tiktok') ? Platform.TIKTOK : Platform.YOUTUBE;
    return {
      platform,
      externalId: `manual-${seed}`,
      url,
      title: 'Добавлено вручную',
      channelName: 'Manual',
      channelId: 'manual',
      views: 10_000_000,
      likes: 300_000,
      comments: 20_000,
      durationS: 300,
      publishedAt: new Date(Date.now() - 86_400_000).toISOString(),
      isCreativeCommons: false,
      hasSpeech: true,
    };
  }
}

export class MockDownloader implements Downloader {
  readonly name = 'mock';
  async download(_url: string, localPath: string): Promise<string> {
    if (realMedia()) await synthVideo(localPath);
    else await touch(localPath, 'MOCK VIDEO');
    return localPath;
  }
}

export class MockSttProvider implements SttProvider {
  readonly name = 'mock';
  async transcribe(_audioPath: string): Promise<TranscriptResult> {
    // 10-минутный транскрипт с пословными таймкодами (для теста границ).
    const segments = [];
    const sampleWords = 'Это очень интересный момент который точно зацепит зрителя до конца'.split(' ');
    for (let sec = 0; sec < 600; sec += 6) {
      const startMs = sec * 1000;
      const words = sampleWords.map((w, i) => ({
        text: w,
        startMs: startMs + i * 500,
        endMs: startMs + (i + 1) * 500,
        speaker: 'A',
      }));
      segments.push({
        startMs,
        endMs: startMs + 6000,
        text: sampleWords.join(' '),
        speaker: 'A',
        words,
      });
    }
    return { language: Language.EN, segments };
  }
}

export class MockLlmProvider implements LlmProvider {
  readonly name = 'mock';

  async findMoments(req: MomentRequest): Promise<ClipMoment[]> {
    const clipLenMs = ((req.clipMinS + req.clipMaxS) / 2) * 1000;
    const moments: ClipMoment[] = [];
    // Расставляем клипы по сценам, не пересекая границы слов.
    const step = Math.max(clipLenMs * 2, Math.floor((req.durationS * 1000) / (req.clipsPerVideo + 1)));
    for (let i = 0; i < req.clipsPerVideo; i += 1) {
      const start = step * (i + 1) - clipLenMs / 2;
      const startMs = Math.max(0, Math.round(start));
      const endMs = Math.min(req.durationS * 1000, startMs + clipLenMs);
      if (endMs - startMs < req.clipMinS * 1000) continue;
      moments.push({
        startMs,
        endMs,
        title: `Момент ${i + 1}`,
        hookText: `Ты не поверишь, что было дальше #${i + 1}`,
        reason: 'Высокая динамика и смена сцены (mock)',
        score: 90 - i * 5,
      });
    }
    return moments;
  }

  async translate(text: string, targetLang: Language): Promise<string> {
    return `[${targetLang}] ${text}`;
  }

  async generateMeta(params: {
    title: string;
    targetLang: Language;
    sourceAuthor: string;
  }): Promise<GeneratedMeta> {
    const ru = params.targetLang === Language.RU;
    return {
      title: ru ? `${params.title} 🔥` : `${params.title} 🔥 (EN)`,
      description: ru ? 'Смотри до конца!' : 'Watch till the end!',
      hashtags: ru ? ['#шортс', '#вирусное', '#топ'] : ['#shorts', '#viral', '#fyp'],
    };
  }
}

export class MockDubProvider implements DubProvider {
  readonly name = 'mock';

  async startDubbing(params: { targetLang: Language }): Promise<DubJob> {
    return { providerJobId: `mock-dub-${params.targetLang}-${Date.now()}` };
  }

  async pollDubbing(jobId: string, outAudioPath: string): Promise<DubPollResult> {
    if (realMedia()) await synthTone(outAudioPath, 440);
    else await touch(outAudioPath, 'MOCK DUB AUDIO');
    const srt = `1\n00:00:00,000 --> 00:00:02,000\nПереведённый текст\n\n2\n00:00:02,000 --> 00:00:05,000\nвторая строка субтитров`;
    return { state: 'done', audioPath: outAudioPath, srt, costUnits: 0.25 };
  }

  async synthesizeVoiceover(params: { outAudioPath: string }): Promise<{ costUnits: number }> {
    if (realMedia()) await synthTone(params.outAudioPath, 660);
    else await touch(params.outAudioPath, 'MOCK TTS AUDIO');
    return { costUnits: 0.2 };
  }
}

export class MockPublisher implements Publisher {
  readonly name = 'mock';
  constructor(readonly platform: string) {}

  async publish(input: PublishInput): Promise<{ externalId: string; url: string }> {
    const id = `mock-${input.platform}-${Date.now()}-${hashString(input.title) % 1000}`;
    return { externalId: id, url: `https://example.com/${input.platform.toLowerCase()}/watch/${id}` };
  }

  async checkStatus(externalId: string): Promise<{ state: 'published'; url: string }> {
    return { state: 'published', url: `https://example.com/watch/${externalId}` };
  }

  async getCreatorInfo(): Promise<CreatorInfo> {
    return { privacyLevels: ['PUBLIC', 'PRIVATE', 'UNLISTED'], maxDurationS: 180 };
  }

  async fetchStats(): Promise<Record<string, number>> {
    return { views: 12345, likes: 678, comments: 90 };
  }
}
