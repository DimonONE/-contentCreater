import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Put, Post, Query } from '@nestjs/common';
import { prisma } from '@content-move/db';
import {
  createAllowedChannelDto,
  parseChannelInput,
  patchAllowedChannelDto,
  Platform,
  RightsStatus,
  sourceChannelKeys,
} from '@content-move/shared';
import { getDiscoveryProvider } from '@content-move/providers';
import { parseOrThrow } from '../common/zod.pipe.js';
import { startDownloadIfReady } from '../common/sources.js';
import { saveProof } from '../common/upload.js';

/**
 * Белый список каналов — авторы, разрешившие нарезку (программы клиппинга,
 * договорённости, свой контент). Источники с этих каналов получают права автоматически.
 */
@Controller('allowed-channels')
export class AllowedChannelsController {
  @Get()
  async list() {
    const channels = await prisma.allowedChannel.findMany({ orderBy: { createdAt: 'desc' } });
    // Сколько источников уже пришло с каждого канала — для наглядности.
    const counts = await prisma.sourceVideo.groupBy({ by: ['platform', 'channelId'], _count: { _all: true } });
    return channels.map((c) => ({
      ...c,
      sources: counts
        .filter((s) => s.platform === c.platform && sourceChannelKeys(c.platform, s.channelId, '').includes(c.channelId))
        .reduce((n, s) => n + s._count._all, 0),
    }));
  }

  @Post()
  async create(@Body() body: unknown) {
    const dto = parseOrThrow(createAllowedChannelDto, body);
    const input = parseChannelInput(dto.platform, dto.channel);
    if (!input) throw new BadRequestException('Не похоже на ссылку на канал, @handle или ID');

    const provider = getDiscoveryProvider(dto.platform);
    const resolved =
      input.kind === 'id' && dto.platform === Platform.TIKTOK
        ? { channelId: input.value, channelName: `@${input.value}` }
        : provider.resolveChannel
          ? await provider.resolveChannel(input).catch(() => null)
          : input.kind === 'id'
            ? { channelId: input.value, channelName: input.value }
            : null;
    if (!resolved) throw new BadRequestException('Канал не найден');

    const channel = await prisma.allowedChannel.upsert({
      where: { platform_channelId: { platform: dto.platform, channelId: resolved.channelId } },
      create: { platform: dto.platform, ...resolved, rightsStatus: dto.rightsStatus, note: dto.note },
      update: { rightsStatus: dto.rightsStatus, note: dto.note ?? undefined },
    });
    const applied = await this.applyToExistingSources(channel);
    return { ...channel, applied };
  }

  @Patch(':id')
  async patch(@Param('id') id: string, @Body() body: unknown) {
    const dto = parseOrThrow(patchAllowedChannelDto, body);
    const exists = await prisma.allowedChannel.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException();
    return prisma.allowedChannel.update({ where: { id }, data: dto });
  }

  /** Удаление из списка не отзывает права у уже найденных источников — их статус хранится у источника. */
  @Delete(':id')
  async remove(@Param('id') id: string) {
    await prisma.allowedChannel.delete({ where: { id } }).catch(() => {
      throw new NotFoundException();
    });
    return { ok: true };
  }

  /** Файл-доказательство разрешения (скриншот, договор). Тело — application/octet-stream. */
  @Put(':id/proof')
  async proof(@Param('id') id: string, @Query('filename') filename: string | undefined, @Body() body: unknown) {
    const exists = await prisma.allowedChannel.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException();
    const proofKey = await saveProof(`rights/channels/${id}`, filename, body);
    return prisma.allowedChannel.update({ where: { id }, data: { proofKey } });
  }

  /**
   * Уже найденные источники этого канала без прав получают статус канала;
   * одобренные среди них сразу уходят в загрузку.
   */
  private async applyToExistingSources(channel: { id: string; platform: string; channelId: string; rightsStatus: RightsStatus; note: string | null }) {
    const candidates = await prisma.sourceVideo.findMany({
      where: { platform: channel.platform as Platform, rightsStatus: RightsStatus.UNKNOWN },
      select: { id: true, channelId: true, channelName: true },
    });
    const ids = candidates
      .filter((s) => sourceChannelKeys(channel.platform, s.channelId, s.channelName).includes(channel.channelId))
      .map((s) => s.id);
    if (ids.length === 0) return 0;
    await prisma.sourceVideo.updateMany({
      where: { id: { in: ids } },
      data: {
        rightsStatus: channel.rightsStatus,
        rightsNote: `Канал в белом списке${channel.note ? `: ${channel.note}` : ''}`,
      },
    });
    for (const id of ids) await startDownloadIfReady(id);
    return ids.length;
  }
}
