import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { prisma } from '@content-move/db';
import { createMusicTrackDto, patchMusicTrackDto } from '@content-move/shared';
import { probe, uploadBuffer } from '@content-move/media';
import { parseOrThrow } from '../common/zod.pipe.js';

export const MUSIC_MAX_BYTES = 50 * 1024 * 1024;
const AUDIO_EXT = /\.(mp3|m4a|aac|wav|ogg|oga|flac|opus)$/i;
const EXT_BY_TYPE: Record<string, string> = {
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/flac': '.flac',
};

/** Библиотека фоновой музыки: только треки с лицензией (ТЗ 2), атрибуция — в описание поста. */
@Controller('music')
export class MusicController {
  @Get()
  list() {
    return prisma.musicTrack.findMany({ orderBy: [{ mood: 'asc' }, { createdAt: 'desc' }] });
  }

  /** Метаданные + (опционально) прямая ссылка на файл — сервер скачает сам. */
  @Post()
  async create(@Body() body: unknown) {
    const dto = parseOrThrow(createMusicTrackDto, body);
    const { fileUrl, ...meta } = dto;
    let file: { buf: Buffer; ext: string } | null = null;
    if (fileUrl) file = await this.fetchAudio(fileUrl); // до создания записи: битая ссылка → 400, без мусора в БД
    const track = await prisma.musicTrack.create({ data: meta });
    return file ? this.attach(track.id, file.buf, file.ext) : track;
  }

  /** Загрузка файла трека сырым телом (application/octet-stream). */
  @Put(':id/file')
  async upload(@Param('id') id: string, @Query('filename') filename: string | undefined, @Body() body: unknown) {
    if (!(await prisma.musicTrack.findUnique({ where: { id } }))) throw new NotFoundException();
    if (!Buffer.isBuffer(body) || body.length === 0) throw new BadRequestException('Пустой файл');
    const ext = extname(filename ?? '').toLowerCase();
    if (!AUDIO_EXT.test(ext)) throw new BadRequestException('Допустимы MP3, M4A, AAC, WAV, OGG, FLAC, OPUS');
    return this.attach(id, body, ext);
  }

  @Patch(':id')
  async patch(@Param('id') id: string, @Body() body: unknown) {
    const dto = parseOrThrow(patchMusicTrackDto, body);
    if (!(await prisma.musicTrack.findUnique({ where: { id } }))) throw new NotFoundException();
    return prisma.musicTrack.update({ where: { id }, data: dto });
  }

  /**
   * Трек убирается из библиотеки; клипы, где он выбран явно, при следующем рендере
   * пойдут без музыки. Уже опубликованные посты не меняются.
   */
  @Delete(':id')
  async remove(@Param('id') id: string) {
    await prisma.musicTrack.delete({ where: { id } }).catch(() => {
      throw new NotFoundException();
    });
    await prisma.clip.updateMany({ where: { music: id }, data: { music: 'none' } });
    return { ok: true };
  }

  private async attach(id: string, buf: Buffer, ext: string) {
    // Длительность — ffprobe по локальной копии; нечитаемый файл не принимаем.
    const local = join(tmpdir(), `cm-music-up-${id}${ext}`);
    await writeFile(local, buf);
    const info = await probe(local).catch(() => null);
    await rm(local, { force: true });
    if (!info || !info.hasAudio || !info.durationS) throw new BadRequestException('Файл не похож на аудио');
    const fileKey = `music/${id}${ext}`;
    await uploadBuffer(fileKey, buf);
    return prisma.musicTrack.update({ where: { id }, data: { fileKey, durationS: Math.round(info.durationS) } });
  }

  private async fetchAudio(url: string): Promise<{ buf: Buffer; ext: string }> {
    const res = await fetch(url, { redirect: 'follow' }).catch(() => null);
    if (!res?.ok) throw new BadRequestException(`Не удалось скачать файл (${res?.status ?? 'сеть'})`);
    const size = Number(res.headers.get('content-length') ?? 0);
    if (size > MUSIC_MAX_BYTES) throw new BadRequestException('Файл больше 50 МБ');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MUSIC_MAX_BYTES) throw new BadRequestException('Файл больше 50 МБ');
    const fromUrl = extname(new URL(url).pathname).toLowerCase();
    const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim();
    const ext = AUDIO_EXT.test(fromUrl) ? fromUrl : EXT_BY_TYPE[type];
    if (!ext) throw new BadRequestException('По ссылке не аудиофайл');
    return { buf, ext };
  }
}
