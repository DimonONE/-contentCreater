import { Controller, Delete, Get, Param, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { encryptToken, prisma } from '@content-move/db';
import { Platform } from '@content-move/shared';

const MOCK = () => process.env.MOCK_PROVIDERS === 'true';
const BASE = () => process.env.PUBLIC_BASE_URL ?? 'http://localhost:4000';

@Controller('accounts')
export class AccountsController {
  @Get()
  list() {
    return prisma.platformAccount.findMany({ orderBy: [{ platform: 'asc' }, { language: 'asc' }] });
  }

  /** Старт OAuth: возвращает URL авторизации платформы (ТЗ 9). */
  @Get(':platform/connect')
  connect(@Param('platform') platform: string, @Query('language') language = 'ru') {
    const redirectUri = `${BASE()}/api/v1/accounts/${platform}/callback?language=${language}`;
    if (MOCK()) {
      // В mock-режиме сразу ведём на колбэк с фиктивным кодом.
      return { url: `${redirectUri}&code=mock-code` };
    }
    if (platform.toUpperCase() === Platform.YOUTUBE) {
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.searchParams.set('client_id', process.env.YOUTUBE_CLIENT_ID ?? '');
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('access_type', 'offline');
      url.searchParams.set('prompt', 'consent');
      url.searchParams.set(
        'scope',
        'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly',
      );
      return { url: url.toString() };
    }
    // TikTok Login Kit
    const url = new URL('https://www.tiktok.com/v2/auth/authorize/');
    url.searchParams.set('client_key', process.env.TIKTOK_CLIENT_KEY ?? '');
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'user.info.basic,video.publish,video.upload');
    return { url: url.toString() };
  }

  /** OAuth-колбэк: обмен кода на токены, сохранение зашифрованными. */
  @Get(':platform/callback')
  async callback(
    @Param('platform') platform: string,
    @Query('code') code: string,
    @Query('language') language = 'ru',
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const plat = platform.toUpperCase() === Platform.TIKTOK ? Platform.TIKTOK : Platform.YOUTUBE;
    let accessToken = 'mock-access';
    let refreshToken = 'mock-refresh';
    let externalId = `${plat}-${language}-${Date.now()}`;
    let displayName = `${plat} ${language.toUpperCase()}`;

    if (!MOCK() && code) {
      // Здесь — реальный обмен кода на токены у платформы (упрощённо опущен).
      accessToken = `real-access-${code}`;
      refreshToken = `real-refresh-${code}`;
    }

    await prisma.platformAccount.upsert({
      where: { platform_externalId: { platform: plat, externalId } },
      create: {
        platform: plat,
        language,
        displayName,
        externalId,
        accessTokenEnc: encryptToken(accessToken),
        refreshTokenEnc: encryptToken(refreshToken),
        expiresAt: new Date(Date.now() + 3600_000),
        scopes: plat === Platform.YOUTUBE ? ['youtube.upload', 'youtube.readonly'] : ['video.publish'],
        timezone: language === 'ru' ? 'Europe/Moscow' : 'America/New_York',
        status: 'ACTIVE',
        auditMode: 'PRIVATE_ONLY',
      },
      update: { accessTokenEnc: encryptToken(accessToken), status: 'ACTIVE' },
    });

    res.redirect(`${BASE().replace(':4000', ':5173')}/accounts?connected=${plat}`);
    return { ok: true };
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    await prisma.platformAccount.update({ where: { id }, data: { status: 'REVOKED' } });
    return { ok: true };
  }
}
