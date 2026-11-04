/**
 * Загрузка через yt-dlp (ТЗ 4: только для источников с подтверждёнными правами).
 */
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Downloader } from '../types.js';

const YTDLP = process.env.YTDLP_PATH ?? 'yt-dlp';

export class YtDlpDownloader implements Downloader {
  readonly name = 'yt-dlp';

  async download(url: string, localPath: string, maxDurationS: number): Promise<string> {
    await mkdir(dirname(localPath), { recursive: true });
    return new Promise((resolve, reject) => {
      const proc = spawn(YTDLP, [
        // Последний вариант «b» — для прямых ссылок на файл: у generic-экстрактора нет
        // высоты кадра, и фильтр height<=1080 иначе отбрасывает единственный формат.
        '-f', 'bv*[height<=1080]+ba/b[height<=1080]/b',
        '--merge-output-format', 'mp4',
        // Два фильтра OR-ятся: пропускаем, если длительность ≤ лимита ИЛИ она
        // неизвестна (generic-экстрактор для прямых mp4/файлов не отдаёт duration).
        '--match-filter', `duration <= ${maxDurationS}`,
        '--match-filter', '!duration',
        '-o', localPath,
        url,
      ]);
      let stderr = '';
      proc.stderr.on('data', (b: Buffer) => (stderr += b.toString()));
      proc.on('error', reject);
      proc.on('close', (code) =>
        code === 0 ? resolve(localPath) : reject(new Error(`yt-dlp ${code}: ${stderr.slice(-300)}`)),
      );
    });
  }
}

/** Метаданные ролика без скачивания (yt-dlp --dump-json). */
export interface YtDlpInfo {
  id: string;
  title?: string;
  description?: string;
  uploader?: string;
  uploader_id?: string;
  channel?: string;
  channel_id?: string;
  license?: string;
  view_count?: number;
  like_count?: number;
  comment_count?: number;
  duration?: number;
  timestamp?: number;
  webpage_url?: string;
}

export function ytDlpInfo(url: string, timeoutMs = 60_000): Promise<YtDlpInfo> {
  return new Promise((resolve, reject) => {
    const proc = spawn(YTDLP, ['--dump-json', '--skip-download', '--no-playlist', '--no-warnings', url]);
    const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs);
    let out = '';
    let stderr = '';
    proc.stdout.on('data', (b: Buffer) => (out += b.toString()));
    proc.stderr.on('data', (b: Buffer) => (stderr += b.toString()));
    proc.on('error', reject);
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`yt-dlp ${code}: ${stderr.slice(-300)}`));
      try {
        resolve(JSON.parse(out) as YtDlpInfo);
      } catch (e) {
        reject(e);
      }
    });
  });
}
