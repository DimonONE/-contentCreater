/**
 * Демо реального медиа-пайплайна Content Move ДО этапа публикации.
 *
 * Прогоняет настоящие функции проекта (@content-move/media), НЕ заглушки:
 *   источник → обрезка → кадрирование 9:16 (blur_fill) → ASS-субтитры по словам
 *   → хук-текст → loudnorm (-14 LUFS) → финальный вертикальный mp4 + превью.
 *
 * Инфраструктура (Postgres/RabbitMQ/Redis/S3) намеренно не используется — она тут
 * не нужна, чтобы увидеть сам ролик. Стадии dub (Piper) и STT (Whisper) требуют
 * отдельной установки локальных моделей, поэтому субтитры берутся из демо-транскрипта,
 * а дорожка — оригинальная. Все ffmpeg-операции настоящие.
 *
 * Запуск (из корня репозитория):
 *   FFMPEG_PATH=... FFPROBE_PATH=... MOCK_PROVIDERS=false pnpm tsx scripts/make-demo-clip.ts
 */
import { createWriteStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';
import { probe, cutAndCrop, render, buildAss } from '@content-move/media';
import { CropMode, type Word } from '@content-move/shared';

const OUT_DIR = join(process.cwd(), 'demo-output');
// Big Buck Bunny — лицензия Creative Commons Attribution (CC-BY). Легальный источник,
// совпадает с rights-блоком системы (статус CREATIVE_COMMONS). Несколько зеркал на случай 403.
const SOURCE_URLS = [
  'https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4',
  'https://archive.org/download/Big_Buck_Bunny_1080p/Big_Buck_Bunny_1080p_surround.mp4',
  'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/1080/Big_Buck_Bunny_1080_10s_30MB.mp4',
  'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
];

// Окно клипа подбирается под фактическую длину источника (см. main).
const CLIP_LEN_MS = 12_000; // целевой 12-секундный вертикальный шортс

// Демо-транскрипт (имитация вывода STT) — чтобы показать выжигание субтитров по словам.
const DEMO_TOKENS = [
  'Этот', 'клип', 'нарезан', 'автоматически', 'из',
  'популярного', 'видео', 'в', 'формате', 'девять',
  'на', 'шестнадцать', 'с', 'субтитрами', 'по', 'словам',
];
function demoWords(clipStartMs: number, clipLenMs: number): Word[] {
  const per = clipLenMs / DEMO_TOKENS.length;
  return DEMO_TOKENS.map((text, i) => ({
    text,
    startMs: Math.round(clipStartMs + i * per),
    endMs: Math.round(clipStartMs + (i + 1) * per),
  }));
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function download(urls: string[], dest: string): Promise<void> {
  if (await exists(dest)) {
    console.log(`  источник уже скачан: ${dest}`);
    return;
  }
  const ua = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' };
  let lastErr = '';
  for (const url of urls) {
    try {
      console.log(`  скачиваю источник (CC-BY): ${url}`);
      const res = await fetch(url, { headers: ua });
      if (!res.ok || !res.body) {
        lastErr = `HTTP ${res.status}`;
        console.log(`    не вышло (${lastErr}), пробую следующее зеркало`);
        continue;
      }
      await pipeline(Readable.fromWeb(res.body as never), createWriteStream(dest));
      return;
    } catch (e) {
      lastErr = String(e);
      console.log(`    ошибка (${lastErr}), пробую следующее зеркало`);
    }
  }
  throw new Error(`все зеркала недоступны: ${lastErr}`);
}

async function sizeMb(p: string): Promise<string> {
  const s = await stat(p);
  return (s.size / 1024 / 1024).toFixed(2) + ' MB';
}

async function main(): Promise<void> {
  await mkdir(OUT_DIR, { recursive: true });
  process.chdir(OUT_DIR); // относительные пути → корректное экранирование для фильтра subtitles на Windows

  const source = 'source.mp4';
  const rawVideo = 'raw.mp4';
  const rawAudio = 'raw.wav';
  const subs = 'subs.ass';
  const finalOut = 'final.mp4';
  const thumb = 'thumb.jpg';

  console.log('\n[1/5] Источник (discovery + download)');
  await download(SOURCE_URLS, source);
  const info = await probe(source);
  console.log(
    `  probe: ${info.width}x${info.height}, ${info.durationS.toFixed(1)}s, ${info.fps.toFixed(0)}fps, audio=${info.hasAudio}`,
  );

  // Окно клипа адаптивно к длине источника (worker-analyze выбирает момент по LLM/сценам).
  const durMs = Math.floor(info.durationS * 1000);
  const clipLen = Math.min(CLIP_LEN_MS, Math.max(4000, durMs - 1000));
  const clipStart = Math.min(durMs > clipLen + 2000 ? 10_000 : 500, durMs - clipLen - 500);
  const clipStartMs = Math.max(0, clipStart);
  const clipEndMs = clipStartMs + clipLen;
  console.log(`  момент клипа: ${(clipStartMs / 1000).toFixed(1)}s → ${(clipEndMs / 1000).toFixed(1)}s`);

  console.log('\n[2/5] Обрезка + кадрирование 9:16 (worker-cut, blur_fill)');
  await cutAndCrop({
    input: source,
    startMs: clipStartMs,
    endMs: clipEndMs,
    cropMode: CropMode.BLUR_FILL,
    outVideo: rawVideo,
    outAudio: rawAudio,
    onProgress: (p) => process.stdout.write(`\r  crop ${p}%   `),
  });
  console.log(`\n  готово: ${rawVideo} (${await sizeMb(rawVideo)})`);

  console.log('\n[3/5] Субтитры ASS по словам (1080x1920)');
  const { writeFile } = await import('node:fs/promises');
  const words = demoWords(clipStartMs, clipLen);
  await writeFile(subs, buildAss(words, { fontSize: 72 }, clipStartMs), 'utf8');
  console.log(`  готово: ${subs} (${words.length} слов)`);

  console.log('\n[4/5] Рендер (worker-render): субтитры + хук-текст + loudnorm -14 LUFS');
  await render({
    rawVideo,
    dubAudio: rawAudio,
    subtitlesPath: subs,
    hookText: 'Смотри до конца!',
    outFinal: finalOut,
    outThumbnail: thumb,
    durationMs: clipLen,
    onProgress: (p) => process.stdout.write(`\r  render ${p}%   `),
  });

  const finalInfo = await probe(finalOut);
  console.log('\n\n[5/5] ГОТОВО — ролик до публикации создан');
  console.log(`  файл:    ${join(OUT_DIR, finalOut)}`);
  console.log(`  размер:  ${await sizeMb(finalOut)}`);
  console.log(`  формат:  ${finalInfo.width}x${finalInfo.height}, ${finalInfo.durationS.toFixed(1)}s`);
  console.log(`  превью:  ${join(OUT_DIR, thumb)}`);
}

main().catch((e) => {
  console.error('\nОШИБКА:', e);
  process.exit(1);
});
