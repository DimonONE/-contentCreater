/**
 * Обёртки ffmpeg/ffprobe (ТЗ 6.2, 6.4). Прогресс читается из `-progress pipe:1`.
 *
 * При MOCK_MEDIA=true (по умолчанию = MOCK_PROVIDERS) операции создают
 * placeholder-файлы и синтетические метаданные, чтобы полный прогон пайплайна
 * проходил в CI без реальных медиа. MOCK_MEDIA=false + MOCK_PROVIDERS=true —
 * внешние API замоканы, но ffmpeg работает по-настоящему (видно реальные ролики).
 */
import { spawn } from 'node:child_process';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { CropMode, MediaInfo } from '@content-move/shared';

const FFMPEG = process.env.FFMPEG_PATH ?? 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH ?? 'ffprobe';
const MOCK = (process.env.MOCK_MEDIA ?? process.env.MOCK_PROVIDERS) === 'true';

export type ProgressCb = (percent: number) => void;

async function ensureDir(p: string): Promise<void> {
  await mkdir(dirname(p), { recursive: true });
}

async function placeholder(path: string, note: string): Promise<void> {
  await ensureDir(path);
  await writeFile(path, `MOCK ${note} ${new Date().toISOString()}`);
}

/** Запуск ffmpeg с парсингом -progress; totalMs нужен для расчёта процента. */
function runFfmpeg(args: string[], totalMs: number, onProgress?: ProgressCb): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, ['-hide_banner', '-nostats', '-progress', 'pipe:1', '-y', ...args]);
    let stderr = '';
    proc.stdout.on('data', (buf: Buffer) => {
      const text = buf.toString();
      const m = /out_time_ms=(\d+)/.exec(text);
      if (m && totalMs > 0 && onProgress) {
        const pct = Math.min(99, Math.round((Number(m[1]) / 1000 / totalMs) * 100));
        onProgress(pct);
      }
    });
    proc.stderr.on('data', (b: Buffer) => (stderr += b.toString()));
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}: ${stderr.slice(-500)}`))));
  });
}

export async function probe(path: string): Promise<MediaInfo> {
  if (MOCK) {
    return { durationS: 600, width: 1920, height: 1080, fps: 30, hasAudio: true };
  }
  return new Promise((resolve, reject) => {
    const proc = spawn(FFPROBE, [
      '-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', path,
    ]);
    let out = '';
    proc.stdout.on('data', (b: Buffer) => (out += b.toString()));
    proc.on('error', reject);
    proc.on('close', () => {
      try {
        const json = JSON.parse(out);
        const v = json.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
        const a = json.streams.find((s: { codec_type: string }) => s.codec_type === 'audio');
        const [num = 30, den = 1] = String(v?.r_frame_rate ?? '30/1').split('/').map(Number);
        resolve({
          durationS: Number(json.format?.duration ?? 0),
          width: v?.width ?? 0,
          height: v?.height ?? 0,
          fps: den ? num / den : 30,
          hasAudio: Boolean(a),
        });
      } catch (e) {
        reject(e);
      }
    });
  });
}

/** Извлечь аудио 16кГц моно (для STT): ffmpeg -i in -vn -ac 1 -ar 16000 out.wav */
export async function extractAudio(input: string, output: string): Promise<void> {
  if (MOCK) return placeholder(output, 'audio.wav');
  await ensureDir(output);
  await runFfmpeg(['-i', input, '-vn', '-ac', '1', '-ar', '16000', output], 0);
}

const cropFilter: Record<CropMode, string> = {
  center_crop:
    "crop='min(iw,ih*9/16)':'min(ih,iw*16/9)',scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920",
  blur_fill:
    'split[a][b];[b]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20[bg];' +
    '[a]scale=1080:1920:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2',
  fit_letterbox:
    'scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black',
};

/** Проход 1 (clip.cut): точная нарезка с перекодированием + кадрирование 9:16. */
export async function cutAndCrop(params: {
  input: string;
  startMs: number;
  endMs: number;
  cropMode: CropMode;
  outVideo: string;
  outAudio: string;
  onProgress?: ProgressCb;
}): Promise<void> {
  const durMs = params.endMs - params.startMs;
  if (MOCK) {
    await placeholder(params.outVideo, 'raw.mp4');
    await placeholder(params.outAudio, 'raw.wav');
    params.onProgress?.(100);
    return;
  }
  await ensureDir(params.outVideo);
  const ss = (params.startMs / 1000).toFixed(3);
  const t = (durMs / 1000).toFixed(3);
  // -ss до -i: при перекодировании нарезка точная (ffmpeg декодирует от ближайшего
  // ключевого кадра и отбрасывает лишнее), но без декодирования всего видео с начала —
  // иначе фрагмент с 9-й минуты фильма режется минутами.
  await runFfmpeg(
    [
      '-ss', ss, '-t', t, '-i', params.input,
      '-vf', cropFilter[params.cropMode],
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-r', '30',
      // Без глав/метаданных исходника (главы mkv превращаются в лишнюю дорожку mp4).
      '-map_chapters', '-1', '-map_metadata', '-1',
      '-an', params.outVideo,
    ],
    durMs,
    params.onProgress,
  );
  await runFfmpeg(['-ss', ss, '-t', t, '-i', params.input, '-vn', '-ac', '2', params.outAudio], durMs);
}

/**
 * Эдит: шоты склеиваются одной командой — каждый вход со своим -ss/-t (быстрая точная
 * перемотка), кадрирование 9:16 на каждом шоте, затем concat видео и звука.
 */
export async function cutMontage(params: {
  input: string;
  segments: { startMs: number; endMs: number }[];
  cropMode: CropMode;
  outVideo: string;
  outAudio: string;
  onProgress?: ProgressCb;
}): Promise<void> {
  const totalMs = params.segments.reduce((s, x) => s + (x.endMs - x.startMs), 0);
  if (MOCK) {
    await placeholder(params.outVideo, 'raw.mp4');
    await placeholder(params.outAudio, 'raw.wav');
    params.onProgress?.(100);
    return;
  }
  await ensureDir(params.outVideo);
  const inputs = params.segments.flatMap((x) => [
    '-ss', (x.startMs / 1000).toFixed(3), '-t', ((x.endMs - x.startMs) / 1000).toFixed(3), '-i', params.input,
  ]);
  const n = params.segments.length;
  const graph = [
    ...params.segments.map(
      (_, i) =>
        `[${i}:v]${cropFilter[params.cropMode]},fps=30,setsar=1,format=yuv420p[v${i}];` +
        `[${i}:a]aformat=sample_rates=48000:channel_layouts=stereo[a${i}]`,
    ),
    `${params.segments.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${n}:v=1:a=1[v][a]`,
  ].join(';');
  await runFfmpeg(
    [
      ...inputs,
      '-filter_complex', graph,
      '-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
      '-map_chapters', '-1', '-map_metadata', '-1', '-an', params.outVideo,
      '-map', '[a]', '-ac', '2', params.outAudio,
    ],
    totalMs,
    params.onProgress,
  );
}

/**
 * Анализ динамики источника для эдита: смены сцен (по уменьшенной копии, 6 к/с) и
 * громкость RMS каждые 0.5 с (по звуку 8 кГц). Два прохода — оба дешёвые.
 */
export async function analyzeDynamics(input: string): Promise<{ stepMs: number; loudDb: number[]; scenesMs: number[] }> {
  const stepMs = 500;
  if (MOCK) return { stepMs, loudDb: Array.from({ length: 1200 }, (_, i) => -30 + 15 * Math.sin(i / 7)), scenesMs: [] };
  const scenesOut = await ffmpegStderr([
    '-i', input, '-an', '-vf', "fps=6,scale=320:-2,select='gt(scene,0.3)',showinfo", '-f', 'null', '-',
  ]);
  const scenesMs = [...scenesOut.matchAll(/pts_time:([\d.]+)/g)].map((m) => Math.round(parseFloat(m[1]!) * 1000));
  const loudOut = await ffmpegStderr([
    '-i', input, '-vn', '-af',
    'aresample=8000,asetnsamples=n=4000:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level',
    '-f', 'null', '-',
  ]);
  const loudDb = [...loudOut.matchAll(/lavfi\.astats\.Overall\.RMS_level=(-?[\d.]+|-inf|inf|nan)/g)].map((m) => {
    const v = parseFloat(m[1]!);
    return Number.isFinite(v) ? v : -90;
  });
  return { stepMs, loudDb, scenesMs };
}

/** ffmpeg с выводом в stderr (showinfo/ametadata печатают туда), без -progress. */
function ffmpegStderr(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, ['-hide_banner', '-nostats', ...args]);
    let err = '';
    proc.stderr.on('data', (b: Buffer) => (err += b.toString()));
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve(err) : reject(new Error(`ffmpeg ${code}: ${err.slice(-300)}`))));
  });
}

export interface RenderParams {
  rawVideo: string;
  dubAudio: string;        // озвученная / оригинальная дорожка
  subtitlesPath?: string;  // ASS
  hookText?: string;
  logoPath?: string | null;
  outFinal: string;
  outThumbnail: string;
  durationMs: number;
  /** Фоновая музыка: duck — под звуком клипа, replace — вместо него. */
  music?: MusicParams;
  onProgress?: ProgressCb;
}

export interface MusicParams {
  path: string;
  mix: 'duck' | 'replace';
  volumeDb: number;
  fadeOutS: number;
}

const LOUDNORM = 'loudnorm=I=-14:TP=-1.5:LRA=11';
const AFMT = 'aformat=sample_rates=48000:channel_layouts=stereo';
// Выравнивание дорожек перед сведением — общая точка отсчёта для громкости музыки.
const STEM_NORM = 'loudnorm=I=-16:TP=-2:LRA=11';

/**
 * Аудиограф для рендера с музыкой (входы: 1 — дорожка клипа, 2 — музыка, зациклена).
 * Обе дорожки сначала приводятся к одной громкости (−16 LUFS), иначе «тише на N dB»
 * считается от громкости самого трека: громкая музыка перекрывает тихий исходник.
 *  - replace: только музыка;
 *  - duck: музыка на volumeDb ниже звука клипа и дополнительно приглушается на речи
 *    (sidechaincompress по дорожке клипа).
 * Затухание музыки в конце, затем loudnorm всего микса (−14 LUFS, как у площадок).
 */
export function musicAudioGraph(m: MusicParams, durationS: number): string {
  const fadeStart = Math.max(0, durationS - m.fadeOutS).toFixed(2);
  const music = `[2:a]${AFMT},${STEM_NORM},volume=${m.volumeDb}dB,afade=t=out:st=${fadeStart}:d=${m.fadeOutS}`;
  if (m.mix === 'replace') return `${music},${LOUDNORM}[aout]`;
  return [
    `${music}[m]`,
    `[1:a]${AFMT},${STEM_NORM},asplit=2[voice][sc]`,
    `[m][sc]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[md]`,
    `[voice][md]amix=inputs=2:duration=longest:normalize=0,${LOUDNORM}[aout]`,
  ].join(';');
}

const HOOK_FONT_SIZE = 64;
const HOOK_LINE_HEIGHT = 80;
// ~26 символов кириллицы при 64 px укладываются в 1080 px с полями.
const HOOK_LINE_CHARS = 26;

/** Перенос по словам; слово длиннее лимита остаётся целым на своей строке. */
export function wrapText(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of text.trim().split(/\s+/)) {
    if (cur && cur.length + 1 + word.length > maxChars) {
      lines.push(cur);
      cur = word;
    } else {
      cur = cur ? `${cur} ${word}` : word;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Экранирование для значения text='…' в drawtext (внутри кавычек запятые безопасны). */
function escapeDrawtext(text: string): string {
  return text.replace(/:/g, '\\:').replace(/'/g, '’');
}

/** Проход 2 (render): сведение с дорожкой, субтитры, хук-текст, loudnorm, превью. */
export async function render(params: RenderParams): Promise<void> {
  if (MOCK) {
    await placeholder(params.outFinal, 'final.mp4');
    await placeholder(params.outThumbnail, 'thumb.jpg');
    params.onProgress?.(100);
    return;
  }
  await ensureDir(params.outFinal);
  const filters: string[] = [];
  if (params.subtitlesPath) filters.push(`subtitles='${params.subtitlesPath.replace(/\\/g, '/')}'`);
  if (params.hookText) {
    // drawtext использует fontconfig по умолчанию; на системах без него (напр. Windows)
    // это приводит к падению. Передаём явный fontfile через DRAWTEXT_FONT.
    const font = process.env.DRAWTEXT_FONT;
    const fontArg = font
      ? `fontfile='${font.replace(/\\/g, '/').replace(/:/g, '\\:')}':`
      : '';
    // drawtext не переносит строки: режем по словам и центрируем каждую строку отдельно,
    // иначе длинный хук уходит за края кадра 1080 px.
    wrapText(params.hookText, HOOK_LINE_CHARS).forEach((line, i) => {
      const safe = escapeDrawtext(line);
      filters.push(
        `drawtext=${fontArg}text='${safe}':fontsize=${HOOK_FONT_SIZE}:fontcolor=white:borderw=4:bordercolor=black:` +
          `x=(w-text_w)/2:y=${120 + i * HOOK_LINE_HEIGHT}:enable='lt(t,3)'`,
      );
    });
  }
  const vf = filters.length ? ['-vf', filters.join(',')] : [];
  const durationS = params.durationMs / 1000;
  // Без музыки — прежняя простая цепочка; с музыкой — аудиограф (-af с ним несовместим).
  const audio = params.music
    ? [
        '-stream_loop', '-1', '-i', params.music.path,
        '-filter_complex', musicAudioGraph(params.music, durationS),
        '-map', '0:v:0', '-map', '[aout]',
      ]
    : ['-map', '0:v:0', '-map', '1:a:0', '-af', LOUDNORM];
  await runFfmpeg(
    [
      '-i', params.rawVideo, '-i', params.dubAudio,
      ...audio,
      ...vf,
      '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'veryfast', '-crf', '20', '-r', '30',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ar', '48000', '-b:a', '192k',
      '-movflags', '+faststart',
      '-map_chapters', '-1', '-map_metadata', '-1',
      '-t', (params.durationMs / 1000).toFixed(3),
      params.outFinal,
    ],
    params.durationMs,
    params.onProgress,
  );
  await runFfmpeg(['-i', params.outFinal, '-ss', '0', '-frames:v', '1', params.outThumbnail], 0);
}

export async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
