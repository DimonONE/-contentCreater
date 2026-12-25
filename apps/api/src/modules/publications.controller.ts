import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { decryptToken, prisma, transition } from '@content-move/db';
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
  type RightsStatus,
  tiktokPostDto,
  type TiktokPostSettings,
} from '@content-move/shared';
import { isMockPlatform, tiktokCreatorInfo } from '@content-move/providers';
import { enqueueJob } from '../common/enqueue.js';
import { parseOrThrow } from '../common/zod.pipe.js';

/**
 * Тестовая публикация: аккаунт на заглушке или пост «опубликован» заглушкой (mock-…).
 * Такие посты никуда не уходили — ссылку не показываем (старые записи хранили example.com).
 */
function mockView(p: { externalPostId: string | null; externalUrl: string | null; account: { platform: string } }) {
  const mock = isMockPlatform(p.account.platform) || Boolean(p.externalPostId?.startsWith('mock-'));
  return { mock, externalUrl: mock ? null : p.externalUrl };
}

const TIKTOK_CONSENT_REQUIRED =
  'Публикация в TikTok требует подтверждения: откройте её и нажмите «Настроить и опубликовать в TikTok»';

/** Настоящий TikTok требует явного выбора пользователя (правила Direct Post). */
function needsTiktokConsent(p: { platformSettings: unknown; account: { platform: string } }): boolean {
  return p.account.platform === Platform.TIKTOK && !isMockPlatform(Platform.TIKTOK) && !p.platformSettings;
}

const LICENSE_REQUIRED = 'Нужна лицензия на источник — публикация заблокирована, пока права не подтверждены';

/** Публикация только с подтверждёнными правами источника (ТЗ 2). */
async function assertLicensed(clipVariantId: string | null): Promise<void> {
  if (!clipVariantId) return; // мем — собственный контент
  const v = await prisma.clipVariant.findUnique({
    where: { id: clipVariantId },
    select: { clip: { select: { source: { select: { rightsStatus: true } } } } },
  });
  if (!v) throw new NotFoundException('Вариант клипа не найден');
  if (!rightsConfirmed(v.clip.source.rightsStatus)) throw new ForbiddenException(LICENSE_REQUIRED);
}

/** Мем — собственный контент; ролик — по правам источника. */
function isLicensed(p: { memeId: string | null; variant: { clip: { source: { rightsStatus: RightsStatus } } } | null }): boolean {
  return Boolean(p.memeId) || Boolean(p.variant && rightsConfirmed(p.variant.clip.source.rightsStatus));
}

@Controller('publications')
export class PublicationsController {
  @Get()
  async list(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('account') account?: string,
    @Query('status') status?: string,
  ) {
    const pubs = await prisma.publication.findMany({
      where: {
        platformAccountId: account || undefined,
        status: status as PublicationStatus | undefined,
        scheduledAt: from || to ? { gte: from ? new Date(from) : undefined, lte: to ? new Date(to) : undefined } : undefined,
      },
      include: {
        account: { select: { id: true, platform: true, language: true, displayName: true, handle: true } },
        meme: { select: { id: true, imageKey: true } },
        variant: { include: { clip: { select: { id: true, title: true, source: { select: { rightsStatus: true } } } } } },
      },
      orderBy: { scheduledAt: 'asc' },
    });
    return pubs.map((p) => ({ ...p, ...mockView(p), needsTiktokConsent: needsTiktokConsent(p) }));
  }

  @Post()
  async create(@Body() body: unknown) {
    const dto = parseOrThrow(createPublicationDto, body);
    const variant = await prisma.clipVariant.findUnique({ where: { id: dto.clipVariantId } });
    if (!variant) throw new NotFoundException('Вариант клипа не найден');
    await assertLicensed(variant.id);

    // Без аккаунта — во все активные аккаунты языка варианта (TikTok и YouTube);
    // где публикация уже есть — пропускаем (уникальность вариант+аккаунт).
    const accounts = dto.platformAccountId
      ? await prisma.platformAccount.findMany({ where: { id: dto.platformAccountId } })
      : await prisma.platformAccount.findMany({ where: { language: variant.lang, status: 'ACTIVE' } });
    if (accounts.length === 0) throw new BadRequestException(`Нет активных аккаунтов для языка ${variant.lang.toUpperCase()} — подключите в «Аккаунтах»`);
    const existing = await prisma.publication.findMany({ where: { clipVariantId: variant.id }, select: { platformAccountId: true } });
    const taken = new Set(existing.map((e) => e.platformAccountId));
    const targets = accounts.filter((a) => !taken.has(a.id));
    if (targets.length === 0) throw new BadRequestException('Публикации для этого ролика уже созданы — смотрите «Публикации»');

    const clip = await prisma.clip.findUnique({ where: { id: variant.clipId }, select: { title: true } });
    const scheduledAt = dto.slot === 'next' ? new Date(Date.now() + 3600_000) : dto.scheduledAt ? new Date(dto.scheduledAt) : null;
    const created = [];
    for (const account of targets) {
      created.push(
        await prisma.publication.create({
          data: {
            clipVariantId: variant.id,
            platformAccountId: account.id,
            scheduledAt,
            status: scheduledAt ? PublicationStatus.SCHEDULED : PublicationStatus.DRAFT,
            title: dto.title ?? clip?.title ?? '',
            description: dto.description ?? '',
            hashtags: dto.hashtags ?? [],
            privacy: dto.privacy ?? (account.auditMode === 'PRIVATE_ONLY' ? 'PRIVATE' : 'PUBLIC'),
          },
        }),
      );
    }
    return created;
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
      const withAccount = await prisma.publication.findUnique({ where: { id }, include: { account: true } });
      if (withAccount && needsTiktokConsent(withAccount)) throw new BadRequestException(TIKTOK_CONSENT_REQUIRED);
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

  /** Карточка публикации: клип, исходник, аккаунт и история попыток (задачи воркеров). */
  @Get(':id')
  async get(@Param('id') id: string) {
    const pub = await prisma.publication.findUnique({
      where: { id },
      include: {
        account: { select: { id: true, platform: true, language: true, displayName: true, handle: true, status: true, auditMode: true } },
        meme: { select: { id: true, imageKey: true, lang: true } },
        variant: {
          include: {
            clip: { select: { id: true, title: true, montageTargetS: true, source: { select: { id: true, title: true, rightsStatus: true, url: true } } } },
          },
        },
      },
    });
    if (!pub) throw new NotFoundException();
    const jobs = await prisma.job.findMany({
      where: { entityType: 'publication', entityId: id },
      orderBy: { createdAt: 'asc' },
      select: { id: true, type: true, status: true, attempt: true, error: true, createdAt: true, finishedAt: true, durationMs: true },
    });
    return {
      ...pub,
      ...mockView(pub),
      jobs,
      licensed: isLicensed(pub),
      needsTiktokConsent: needsTiktokConsent(pub),
    };
  }

  /**
   * Данные для экрана «Опубликовать в TikTok»: свежий creator_info (ник, аватар, варианты
   * видимости, запреты взаимодействий, макс. длительность), превью и текущая подпись.
   */
  @Get(':id/tiktok')
  async tiktokScreen(@Param('id') id: string) {
    const pub = await this.tiktokPub(id);
    let creator;
    try {
      creator = await tiktokCreatorInfo(decryptToken(pub.account.accessTokenEnc ?? ''));
    } catch (e) {
      // Правила: если сейчас публиковать нельзя — остановить и предложить повторить позже.
      throw new BadRequestException(`TikTok сейчас не даёт публиковать с этого аккаунта — попробуйте позже. ${(e as Error).message}`);
    }
    return {
      creator,
      account: { displayName: pub.account.displayName, handle: pub.account.handle },
      videoKey: pub.variant?.finalKey ?? null,
      imageKey: pub.meme?.imageKey ?? null,
      /** Отправка во входящие TikTok — нужен scope video.upload */
      canInbox: Boolean(pub.meme) && pub.account.scopes.includes('video.upload'),
      durationS: pub.variant ? Math.round((pub.variant.clip.endMs - pub.variant.clip.startMs) / 1000) : 0,
      caption: pub.description?.trim() || `${pub.title} ${pub.hashtags.join(' ')}`.trim(),
      licensed: isLicensed(pub),
      settings: pub.platformSettings,
      suggestedAt: pub.scheduledAt,
    };
  }

  /** Подтверждение пользователем на экране TikTok → публикация сейчас или в выбранное время. */
  @Post(':id/tiktok')
  async tiktokPost(@Param('id') id: string, @Body() body: unknown) {
    const dto = parseOrThrow(tiktokPostDto, body);
    const pub = await this.tiktokPub(id);
    if (!isLicensed(pub)) throw new ForbiddenException(LICENSE_REQUIRED);
    if (['QUEUED', 'UPLOADING', 'PROCESSING', 'PUBLISHED'].includes(pub.status)) {
      throw new BadRequestException('Публикация уже отправлена');
    }
    const inbox = dto.mode === 'inbox';
    if (inbox && !(pub.memeId && pub.account.scopes.includes('video.upload'))) {
      throw new BadRequestException('Для отправки во входящие TikTok нужен scope video.upload — включите его в приложении TikTok и переподключите аккаунт');
    }
    if (pub.meme && pub.meme.status !== 'READY') throw new BadRequestException('Мем ещё не готов');
    // Повторная проверка по свежему creator_info — UI мог устареть.
    const creator = await tiktokCreatorInfo(decryptToken(pub.account.accessTokenEnc ?? '')).catch((e: Error) => {
      throw new BadRequestException(`TikTok сейчас не даёт публиковать — попробуйте позже. ${e.message}`);
    });
    if (!inbox && !creator.privacyLevelOptions.includes(dto.privacyLevel)) throw new BadRequestException('Эта видимость недоступна для аккаунта');
    if ((dto.allowComment && creator.commentDisabled) || (dto.allowDuet && creator.duetDisabled) || (dto.allowStitch && creator.stitchDisabled)) {
      throw new BadRequestException('Это взаимодействие отключено в настройках аккаунта TikTok');
    }
    const durationS = pub.variant ? (pub.variant.clip.endMs - pub.variant.clip.startMs) / 1000 : 0;
    if (durationS > creator.maxVideoPostDurationSec) {
      throw new BadRequestException(`Ролик длиннее, чем разрешено аккаунту (${creator.maxVideoPostDurationSec} с)`);
    }
    const when = dto.publishAt ? new Date(dto.publishAt) : null;
    if (when && when.getTime() < Date.now() - 60_000) throw new BadRequestException('Время уже прошло — выберите новое');

    const settings: TiktokPostSettings = {
      mode: dto.mode,
      autoMusic: dto.autoMusic,
      privacyLevel: dto.privacyLevel,
      allowComment: dto.allowComment,
      allowDuet: dto.allowDuet,
      allowStitch: dto.allowStitch,
      brandOrganic: dto.disclose && dto.brandOrganic,
      brandedContent: dto.disclose && dto.brandedContent,
      consentAt: new Date().toISOString(),
    };
    await prisma.publication.update({
      where: { id },
      data: {
        platformSettings: settings as object,
        description: dto.caption,
        privacy: inbox || dto.privacyLevel === 'SELF_ONLY' ? 'PRIVATE' : 'PUBLIC',
        status: when ? PublicationStatus.SCHEDULED : PublicationStatus.QUEUED,
        scheduledAt: when ?? new Date(),
        errorCode: null,
        errorMessage: null,
      },
    });
    if (!when) await enqueueJob(Queue.PUBLISH_TIKTOK, JobType.PUBLISH, 'publication', id);
    return { ok: true, scheduled: Boolean(when) };
  }

  /** Проверка публикации через Chrome (Selenium): ролик выходит по-настоящему, видимость — как на странице TikTok. */
  @Post(':id/tiktok-browser')
  async tiktokBrowser(@Param('id') id: string) {
    const pub = await this.tiktokPub(id);
    if (pub.meme ? pub.meme.status !== 'READY' || !pub.meme.imageKey : !pub.variant?.finalKey) {
      throw new BadRequestException(pub.meme ? 'Мем ещё не готов' : 'Ролик ещё не готов');
    }
    if (!isLicensed(pub)) throw new ForbiddenException(LICENSE_REQUIRED);
    // Условие в самом UPDATE: два быстрых нажатия не поставят две задачи.
    const { count } = await prisma.publication.updateMany({
      where: { id, status: { in: [PublicationStatus.DRAFT, PublicationStatus.SCHEDULED, PublicationStatus.FAILED] } },
      data: { status: PublicationStatus.QUEUED, scheduledAt: new Date(), errorCode: null, errorMessage: null },
    });
    if (count === 0) throw new BadRequestException('Публикация уже отправлена или отменена');
    await enqueueJob(Queue.PUBLISH_TIKTOK, JobType.PUBLISH, 'publication', id, { via: 'browser' });
    return { ok: true };
  }

  private async tiktokPub(id: string) {
    const pub = await prisma.publication.findUnique({
      where: { id },
      include: { account: true, meme: true, variant: { include: { clip: { include: { source: true } } } } },
    });
    if (!pub) throw new NotFoundException();
    if (pub.account.platform !== Platform.TIKTOK) throw new BadRequestException('Это не публикация TikTok');
    if (isMockPlatform(Platform.TIKTOK)) throw new BadRequestException('TikTok в тестовом режиме');
    if (pub.account.status !== 'ACTIVE') throw new BadRequestException('Аккаунт TikTok отключён — переподключите в «Аккаунтах»');
    return pub;
  }

  @Post(':id/publish-now')
  async publishNow(@Param('id') id: string) {
    const pub = await prisma.publication.findUnique({ where: { id }, include: { account: true } });
    if (!pub) throw new NotFoundException();
    await assertLicensed(pub.clipVariantId);
    if (needsTiktokConsent(pub)) throw new BadRequestException(TIKTOK_CONSENT_REQUIRED);
    // Новая попытка — прежняя ошибка больше не актуальна.
    await prisma.publication.update({ where: { id }, data: { status: PublicationStatus.QUEUED, scheduledAt: new Date(), errorCode: null, errorMessage: null } });
    const queue = pub.account.platform === Platform.YOUTUBE ? Queue.PUBLISH_YOUTUBE : Queue.PUBLISH_TIKTOK;
    await enqueueJob(queue, JobType.PUBLISH, 'publication', id);
    return { ok: true };
  }
}
