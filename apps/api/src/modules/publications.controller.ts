import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { prisma, transition } from '@content-move/db';
import { publishEvent } from '@content-move/queue';
import {
  createPublicationDto,
  EntityType,
  JobType,
  patchPublicationDto,
  Platform,
  PublicationStatus,
  Queue,
  rightsConfirmed,
} from '@content-move/shared';
import { enqueueJob } from '../common/enqueue.js';
import { parseOrThrow } from '../common/zod.pipe.js';

const LICENSE_REQUIRED = 'Нужна лицензия на источник — публикация заблокирована, пока права не подтверждены';

/** Публикация только с подтверждёнными правами источника (ТЗ 2). */
async function assertLicensed(clipVariantId: string): Promise<void> {
  const v = await prisma.clipVariant.findUnique({
    where: { id: clipVariantId },
    select: { clip: { select: { source: { select: { rightsStatus: true } } } } },
  });
  if (!v) throw new NotFoundException('Вариант клипа не найден');
  if (!rightsConfirmed(v.clip.source.rightsStatus)) throw new ForbiddenException(LICENSE_REQUIRED);
}

@Controller('publications')
export class PublicationsController {
  @Get()
  list(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('account') account?: string,
    @Query('status') status?: string,
  ) {
    return prisma.publication.findMany({
      where: {
        platformAccountId: account || undefined,
        status: status as PublicationStatus | undefined,
        scheduledAt: from || to ? { gte: from ? new Date(from) : undefined, lte: to ? new Date(to) : undefined } : undefined,
      },
      include: { account: true, variant: { include: { clip: true } } },
      orderBy: { scheduledAt: 'asc' },
    });
  }

  @Post()
  async create(@Body() body: unknown) {
    const dto = parseOrThrow(createPublicationDto, body);
    const variant = await prisma.clipVariant.findUnique({ where: { id: dto.clipVariantId } });
    if (!variant) throw new NotFoundException('Вариант клипа не найден');
    await assertLicensed(variant.id);

    let accountId = dto.platformAccountId;
    if (!accountId) {
      const acc = await prisma.platformAccount.findFirst({
        where: { language: variant.lang, status: 'ACTIVE', platform: Platform.YOUTUBE },
      });
      if (!acc) throw new BadRequestException('Нет аккаунта для языка варианта');
      accountId = acc.id;
    }
    const account = await prisma.platformAccount.findUnique({ where: { id: accountId } });
    if (!account) throw new NotFoundException('Аккаунт не найден');

    const scheduledAt = dto.slot === 'next' ? new Date(Date.now() + 3600_000) : dto.scheduledAt ? new Date(dto.scheduledAt) : null;

    return prisma.publication.create({
      data: {
        clipVariantId: dto.clipVariantId,
        platformAccountId: accountId,
        scheduledAt,
        status: scheduledAt ? PublicationStatus.SCHEDULED : PublicationStatus.DRAFT,
        title: dto.title ?? '',
        description: dto.description ?? '',
        hashtags: dto.hashtags ?? [],
        privacy: dto.privacy ?? (account.auditMode === 'PRIVATE_ONLY' ? 'PRIVATE' : 'PUBLIC'),
      },
    });
  }

  @Patch(':id')
  async patch(@Param('id') id: string, @Body() body: unknown) {
    const dto = parseOrThrow(patchPublicationDto, body);
    const pub = await prisma.publication.findUnique({ where: { id } });
    if (!pub) throw new NotFoundException();
    // Перенос/отмена возможны только до QUEUED (ТЗ 5).
    if (dto.status || dto.scheduledAt) {
      const locked: PublicationStatus[] = [
        PublicationStatus.QUEUED,
        PublicationStatus.UPLOADING,
        PublicationStatus.PROCESSING,
        PublicationStatus.PUBLISHED,
      ];
      if (locked.includes(pub.status)) {
        throw new BadRequestException('Публикация уже в обработке — изменить нельзя');
      }
    }
    if (dto.status === 'CANCELLED') {
      await transition(EntityType.PUBLICATION, id, pub.status, PublicationStatus.CANCELLED, { publisher: publishEvent });
    } else if (dto.status === 'DRAFT' && pub.status !== PublicationStatus.DRAFT) {
      // Снять с расписания: диспетчер берёт только SCHEDULED, время остаётся для возврата.
      await transition(EntityType.PUBLICATION, id, pub.status, PublicationStatus.DRAFT, { publisher: publishEvent });
    } else if (dto.status === 'SCHEDULED' && pub.status !== PublicationStatus.SCHEDULED) {
      await assertLicensed(pub.clipVariantId);
      const when = dto.scheduledAt ? new Date(dto.scheduledAt) : pub.scheduledAt;
      if (!when) throw new BadRequestException('Укажите время публикации');
      if (when.getTime() < Date.now() - 60_000) throw new BadRequestException('Время уже прошло — выберите новое');
      await transition(EntityType.PUBLICATION, id, pub.status, PublicationStatus.SCHEDULED, { publisher: publishEvent });
    }
    return prisma.publication.update({
      where: { id },
      data: {
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : undefined,
        title: dto.title ?? undefined,
        description: dto.description ?? undefined,
        hashtags: dto.hashtags ?? undefined,
      },
    });
  }

  @Post(':id/publish-now')
  async publishNow(@Param('id') id: string) {
    const pub = await prisma.publication.findUnique({ where: { id }, include: { account: true } });
    if (!pub) throw new NotFoundException();
    await assertLicensed(pub.clipVariantId);
    await prisma.publication.update({ where: { id }, data: { status: PublicationStatus.QUEUED, scheduledAt: new Date() } });
    const queue = pub.account.platform === Platform.YOUTUBE ? Queue.PUBLISH_YOUTUBE : Queue.PUBLISH_TIKTOK;
    await enqueueJob(queue, JobType.PUBLISH, 'publication', id);
    return { ok: true };
  }
}
