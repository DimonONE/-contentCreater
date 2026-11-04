import { Controller, Get, Headers, NotFoundException, Query, Res } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname } from 'node:path';
import type { FastifyReply } from 'fastify';
import { mockFilePath, presignGet } from '@content-move/media';

const CONTENT_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.wav': 'audio/wav',
  '.ass': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
};

@Controller('media')
export class MediaController {
  /** Короткоживущий presigned URL для превью/плеера (ТЗ 9, 11: ≤ 15 мин). */
  @Get()
  async get(@Query('key') key: string) {
    const url = await presignGet(key, 900);
    return { url };
  }

  /**
   * Отдача файла из mock-хранилища (MOCK_PROVIDERS=true, без S3/MinIO).
   * Поддерживает Range — иначе в <video> не работает перемотка.
   */
  @Get('file')
  async file(@Query('key') key: string, @Headers('range') range: string | undefined, @Res() reply: FastifyReply) {
    const path = key ? mockFilePath(key) : null;
    if (!path) throw new NotFoundException();
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new NotFoundException();

    const size = info.size;
    reply.header('Content-Type', CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream');
    reply.header('Accept-Ranges', 'bytes');
    reply.header('Cache-Control', 'private, max-age=60');

    const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null;
    if (m && (m[1] || m[2])) {
      // bytes=a-b, bytes=a- или суффикс bytes=-n (последние n байт).
      const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start >= size || start > end) {
        reply.header('Content-Range', `bytes */${size}`);
        return reply.status(416).send();
      }
      reply.header('Content-Range', `bytes ${start}-${end}/${size}`);
      reply.header('Content-Length', end - start + 1);
      return reply.status(206).send(createReadStream(path, { start, end }));
    }
    reply.header('Content-Length', size);
    return reply.send(createReadStream(path));
  }
}
