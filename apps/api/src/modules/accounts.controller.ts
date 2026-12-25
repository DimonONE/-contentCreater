import { BadRequestException, Controller, Delete, Get, NotFoundException, Param, Post, Query, Res } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import { encryptToken, prisma } from '@content-move/db';
import { Platform } from '@content-move/shared';
import {
  automationAuthorize,
  automationConfigured,
  automationStatus,
  isMockPlatform,
  tiktokAuthorizeUrl,
  tiktokConfigured,
  tiktokUserInfo,
  tiktokExchangeCode,
} from '@content-move/providers';
import { Public } from '../common/auth.guard.js';

/** Публичный адрес панели (https-домен туннеля/прокси) — из него строится redirect_uri. */
const BASE = () => (process.env.PUBLIC_BASE_URL ?? 'http://localhost').replace(/\/$/, '');
const STATE_TTL_MS = 10 * 60_000;

function toPlatform(raw: string): Platform {
  const p = raw.toUpperCase();
  if (p !== Platform.TIKTOK && p !== Platform.YOUTUBE) throw new BadRequestException('Неизвестная платформа');
  return p;
}

/** redirect_uri без query: TikTok/Google требуют точного совпадения с зарегистрированным. */
const redirectUri = (platform: Platform) => `${BASE()}/api/v1/accounts/${platform.toLowerCase()}/callback`;

/**
 * state = base64url(payload).hmac — язык аккаунта и защита от CSRF. Подпись JWT_SECRET
 * доказывает, что вход начал оператор из панели, поэтому сам колбэк публичный
 * (браузер может прийти на него с другого домена, без cookie сессии).
 */
function signState(platform: Platform, language: string): string {
  const payload = Buffer.from(
    JSON.stringify({ p: platform, l: language, n: randomBytes(8).toString('hex'), e: Date.now() + STATE_TTL_MS }),
  ).toString('base64url');
  return `${payload}.${hmac(payload)}`;
}

function verifyState(state: string | undefined, platform: Platform): { language: string } | null {
  const [payload, sig] = (state ?? '').split('.');
  if (!payload || !sig) return null;
  const expected = Buffer.from(hmac(payload));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { p: string; l: string; e: number };
  if (data.p !== platform || data.e < Date.now()) return null;
  return { language: data.l === 'en' ? 'en' : 'ru' };
}

function hmac(value: string): string {
  return createHmac('sha256', process.env.JWT_SECRET ?? 'dev-secret').update(value).digest('base64url');
}

@Controller('accounts')
export class AccountsController {
  @Get()
  async list() {
    const accounts = await prisma.platformAccount.findMany({ orderBy: [{ platform: 'asc' }, { language: 'asc' }] });
    // Тестовый аккаунт — на платформе в режиме заглушек: публикации туда никуда не уходят.
    return accounts.map(({ accessTokenEnc: _a, refreshTokenEnc: _r, ...a }) => ({ ...a, mock: isMockPlatform(a.platform) }));
  }

  /** Режим платформ для экрана «Аккаунты»: что подключено и что сделать дальше. */
  @Get('platforms')
  platforms() {
    const https = BASE().startsWith('https://');
    return [Platform.TIKTOK, Platform.YOUTUBE].map((platform) => ({
      platform,
      mode: isMockPlatform(platform) ? 'mock' : 'real',
      keys: platform === Platform.TIKTOK ? tiktokConfigured() : Boolean(process.env.YOUTUBE_CLIENT_ID),
      https,
      publicUrl: BASE(),
      redirectUri: redirectUri(platform),
    }));
  }

  /** Старт OAuth: возвращает URL авторизации платформы (ТЗ 9). */
  @Get(':platform/connect')
  connect(@Param('platform') rawPlatform: string, @Query('language') language = 'ru') {
    const platform = toPlatform(rawPlatform);
    const state = signState(platform, language);
    if (isMockPlatform(platform)) {
      // Заглушка: сразу на колбэк с фиктивным кодом.
      return { url: `${redirectUri(platform)}?code=mock-code&state=${encodeURIComponent(state)}` };
    }
    if (platform === Platform.YOUTUBE) {
      throw new BadRequestException('YouTube пока не подключён — работает на заглушках');
    }
    if (!tiktokConfigured()) {
      throw new BadRequestException('Не заданы TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET');
    }
    return { url: tiktokAuthorizeUrl(redirectUri(platform), state) };
  }

  /** OAuth-колбэк: обмен кода на токены, сохранение зашифрованными, возврат в панель. */
  @Public()
  @Get(':platform/callback')
  async callback(
    @Param('platform') rawPlatform: string,
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') oauthError: string | undefined,
    @Res() res: FastifyReply,
  ) {
    // Явный 302: Nest заранее ставит 200, и без кода браузер не пойдёт по Location.
    const back = (params: Record<string, string>) => res.redirect(302, `${BASE()}/accounts?${new URLSearchParams(params)}`);
    const platform = toPlatform(rawPlatform);
    const verified = verifyState(state, platform);
    if (!verified) return back({ error: 'Ссылка входа устарела или подделана — начните подключение заново' });
    if (oauthError || !code) return back({ error: `Платформа отклонила вход: ${oauthError ?? 'нет кода'}` });
    const { language } = verified;

    try {
      if (isMockPlatform(platform)) {
        await this.save(platform, language, {
          externalId: `${platform}-${language}-${Date.now()}`,
          displayName: `${platform} ${language.toUpperCase()}`,
          accessToken: 'mock-access',
          refreshToken: 'mock-refresh',
          expiresAt: new Date(Date.now() + 3600_000),
          scopes: ['video.publish'],
        });
        return back({ connected: platform });
      }

      // Реальный TikTok: код → токены (access 24 ч, refresh 365 дней).
      const tokens = await tiktokExchangeCode(code, redirectUri(platform));
      const info = await tiktokUserInfo(tokens.accessToken);
      const name = info.displayName ?? `TikTok ${language.toUpperCase()}`;
      await this.save(platform, language, {
        externalId: tokens.openId,
        displayName: name,
        handle: info.username,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
        scopes: tokens.scopes,
      });
      return back({ connected: platform, name });
    } catch (e) {
      return back({ error: (e as Error).message.slice(0, 200) });
    }
  }

  /** Сессия Chrome для публикации через браузер (сервис tiktok-automation). */
  @Get(':id/browser')
  async browserStatus(@Param('id') id: string) {
    if (!automationConfigured()) return { configured: false };
    const externalId = await this.tiktokExternalId(id);
    try {
      return { configured: true, ...(await automationStatus(externalId)) };
    } catch (e) {
      return { configured: true, status: 'unavailable', error: (e as Error).message };
    }
  }

  /** Открыть страницу входа в Chrome; войти нужно вручную в окне noVNC. */
  @Post(':id/browser/authorize')
  async browserAuthorize(@Param('id') id: string) {
    const externalId = await this.tiktokExternalId(id);
    try {
      await automationAuthorize(externalId);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    return { ok: true };
  }

  private async tiktokExternalId(id: string): Promise<string> {
    const a = await prisma.platformAccount.findUnique({ where: { id }, select: { platform: true, externalId: true } });
    if (!a) throw new NotFoundException();
    if (a.platform !== Platform.TIKTOK) throw new BadRequestException('Это не аккаунт TikTok');
    return a.externalId;
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    await prisma.platformAccount.update({ where: { id }, data: { status: 'REVOKED' } });
    return { ok: true };
  }

  private async save(
    platform: Platform,
    language: string,
    a: { externalId: string; displayName: string; handle?: string | null; accessToken: string; refreshToken: string; expiresAt: Date; scopes: string[] },
  ) {
    const tokens = {
      accessTokenEnc: encryptToken(a.accessToken),
      refreshTokenEnc: encryptToken(a.refreshToken),
      expiresAt: a.expiresAt,
      scopes: a.scopes,
      status: 'ACTIVE' as const,
    };
    await prisma.platformAccount.upsert({
      where: { platform_externalId: { platform, externalId: a.externalId } },
      create: {
        platform,
        language,
        displayName: a.displayName,
        handle: a.handle ?? null,
        externalId: a.externalId,
        timezone: language === 'ru' ? 'Europe/Moscow' : 'America/New_York',
        // Неаудированное приложение TikTok публикует только приватно (ТЗ 2).
        auditMode: 'PRIVATE_ONLY',
        ...tokens,
      },
      // Повторное подключение того же аккаунта: свежие токены, язык как выбран сейчас.
      update: { ...tokens, language, displayName: a.displayName, handle: a.handle ?? undefined },
    });
  }
}
