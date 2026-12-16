import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Res } from '@nestjs/common';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import { prisma, recentMemeTexts } from '@content-move/db';
import { createMemeDto, generateMemesDto, JobType, normalizeHashtags, patchMemeDto, Queue, type MemeIdea, type MemePanel } from '@content-move/shared';
import { deletePrefix, downloadFile } from '@content-move/media';
import { generateMemeIdeas, memeProvider } from '@content-move/providers';
import { Public } from '../common/auth.guard.js';
import { enqueueJob } from '../common/enqueue.js';
import { parseOrThrow } from '../common/zod.pipe.js';

const IN_FLIGHT = ['QUEUED', 'UPLOADING', 'PROCESSING'] as const;

/** Мемы: идея (LLM или своя) → картинка с текстом → фото-пост TikTok. */
@Controller('memes')
export class MemesController {
  @Get()
  async list() {
    const items = await prisma.meme.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { publications: { select: { id: true, status: true } } },
    });
    return { items, provider: memeProvider() };
  }

  /** Придумать пачку мемов и поставить картинки в очередь. */
  @Post('generate')
  async generate(@Body() body: unknown) {
    const dto = parseOrThrow(generateMemesDto, body);
    const recent = await recentMemeTexts(dto.lang);
    const ideas = await generateMemeIdeas({ ...dto, recent }).catch((e: Error) => {
      throw new BadRequestException(e.name === 'TimeoutError' ? 'Модель не ответила вовремя — попробуйте ещё раз' : e.message);
    });
    return Promise.all(ideas.map((idea) => this.create(idea, dto.lang, dto.topic)));
  }

  @Post()
  add(@Body() body: unknown) {
    const dto = parseOrThrow(createMemeDto, body);
    return this.create(dto.idea, dto.lang);
  }

  /** Правка: картинка остаётся, если не менялись её описание и формат. */
  @Patch(':id')
  async patch(@Param('id') id: string, @Body() body: unknown) {
    const { idea } = parseOrThrow(patchMemeDto, body);
    const meme = await this.editable(id);
    const old = meme.panels as unknown as MemePanel[];
    const panels = idea.panels.map((p, i) => ({
      ...p,
      imageKey: idea.layout === meme.layout && old[i]?.prompt === p.prompt ? old[i]?.imageKey : undefined,
    }));
    return this.rebuild(id, { layout: idea.layout, panels, caption: idea.caption, hashtags: normalizeHashtags(idea.hashtags) });
  }

  /** Новая картинка с тем же текстом (и повтор после ошибки). */
  @Post(':id/regenerate')
  async regenerate(@Param('id') id: string) {
    const meme = await this.editable(id);
    return this.rebuild(id, { panels: (meme.panels as unknown as MemePanel[]).map((p) => ({ ...p, imageKey: undefined })) });
  }

  /** Черновик публикации в TikTok; отправка — на экране подтверждения. */
  @Post(':id/publish')
  async publish(@Param('id') id: string) {
    const meme = await prisma.meme.findUnique({ where: { id }, include: { publications: { orderBy: { createdAt: 'desc' } } } });
    if (!meme) throw new NotFoundException();
    if (meme.status !== 'READY') throw new BadRequestException('Мем ещё не готов');
    const accounts = await prisma.platformAccount.findMany({ where: { platform: 'TIKTOK', status: 'ACTIVE' }, orderBy: { createdAt: 'desc' } });
    const account = accounts.find((a) => a.language === meme.lang) ?? accounts[0];
    if (!account) throw new BadRequestException('Нет подключённого аккаунта TikTok — добавьте в «Аккаунтах»');
    const existing = meme.publications.find((p) => p.platformAccountId === account.id);
    const texts = { title: meme.caption.slice(0, 90), description: `${meme.caption}\n\n${meme.hashtags.join(' ')}`.trim(), hashtags: meme.hashtags };
    if (existing) {
      if (existing.status !== 'CANCELLED' && existing.status !== 'DRAFT') return existing;
      return prisma.publication.update({ where: { id: existing.id }, data: { ...texts, status: 'DRAFT' } });
    }
    return prisma.publication.create({ data: { memeId: id, platformAccountId: account.id, status: 'DRAFT', ...texts } });
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    await this.editable(id);
    await prisma.meme.delete({ where: { id } });
    await deletePrefix(`memes/${id}/`);
    return { ok: true };
  }

  /**
   * Публичная картинка: TikTok забирает фото по ссылке. Открыта только для мемов,
   * отправленных на публикацию; остальные видны лишь в панели.
   */
  @Public()
  @Get(':id/image.jpg')
  async image(@Param('id') id: string, @Res() reply: FastifyReply) {
    const meme = await prisma.meme.findFirst({
      where: { id, publications: { some: { status: { in: [...IN_FLIGHT, 'PUBLISHED'] } } } },
      select: { imageKey: true },
    });
    if (!meme?.imageKey) throw new NotFoundException();
    const tmp = join(tmpdir(), `cm-meme-${randomUUID()}.jpg`);
    try {
      const buf = await readFile(await downloadFile(meme.imageKey, tmp));
      return reply.header('Content-Type', 'image/jpeg').header('Content-Length', buf.length).send(buf);
    } finally {
      await rm(tmp, { force: true });
    }
  }

  private async create(idea: MemeIdea, lang: string, topic?: string) {
    const meme = await prisma.meme.create({
      data: { lang, topic: topic || null, layout: idea.layout, panels: idea.panels, caption: idea.caption, hashtags: normalizeHashtags(idea.hashtags) },
    });
    await enqueueJob(Queue.MEME_GENERATE, JobType.MEME, 'meme', meme.id);
    return meme;
  }

  private async editable(id: string) {
    const meme = await prisma.meme.findUnique({ where: { id }, include: { publications: { select: { status: true } } } });
    if (!meme) throw new NotFoundException();
    if (meme.publications.some((p) => (IN_FLIGHT as readonly string[]).includes(p.status))) {
      throw new BadRequestException('Мем сейчас публикуется — подождите завершения');
    }
    return meme;
  }

  private async rebuild(id: string, data: { layout?: string; panels: MemePanel[]; caption?: string; hashtags?: string[] }) {
    const meme = await prisma.meme.update({
      where: { id },
      data: { ...data, panels: JSON.parse(JSON.stringify(data.panels)), status: 'GENERATING', errorCode: null, errorMessage: null },
    });
    await enqueueJob(Queue.MEME_GENERATE, JobType.MEME, 'meme', id);
    return meme;
  }
}
