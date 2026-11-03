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
        '-f', 'bv*[height<=1080]+ba/b[height<=1080]',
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
