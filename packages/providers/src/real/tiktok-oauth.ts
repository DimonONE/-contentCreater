/**
 * TikTok Login Kit (OAuth 2.0, web). Документация:
 * https://developers.tiktok.com/doc/oauth-user-access-token-management
 *  - access_token живёт 24 ч, refresh_token — 365 дней;
 *  - redirect_uri должен в точности совпадать с зарегистрированным в приложении,
 *    поэтому язык/CSRF передаём через `state`, а не query-параметрами.
 */
const AUTH_URL = 'https://www.tiktok.com/v2/auth/authorize/';
const TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/';
const USER_URL = 'https://open.tiktokapis.com/v2/user/info/';

/**
 * Запрашиваемые scopes должны быть включены в приложении (и в Sandbox отдельно), иначе
 * TikTok отвечает ошибкой «scope». По умолчанию — минимум для Direct Post. Добавить
 * user.info.profile (username → каноническая ссылка на пост) можно через TIKTOK_SCOPES.
 */
export const tiktokScopes = (): string[] =>
  (process.env.TIKTOK_SCOPES || 'user.info.basic,video.publish')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export interface TiktokTokens {
  accessToken: string;
  refreshToken: string;
  openId: string;
  expiresAt: Date;
  refreshExpiresAt: Date;
  scopes: string[];
}

const clientKey = () => process.env.TIKTOK_CLIENT_KEY ?? '';
const clientSecret = () => process.env.TIKTOK_CLIENT_SECRET ?? '';

export function tiktokConfigured(): boolean {
  return Boolean(clientKey() && clientSecret());
}

export function tiktokAuthorizeUrl(redirectUri: string, state: string): string {
  const url = new URL(AUTH_URL);
  url.searchParams.set('client_key', clientKey());
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', tiktokScopes().join(','));
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  return url.toString();
}

async function tokenRequest(params: Record<string, string>): Promise<TiktokTokens> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' },
    body: new URLSearchParams({ client_key: clientKey(), client_secret: clientSecret(), ...params }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    open_id?: string;
    expires_in?: number;
    refresh_expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !data.access_token || !data.open_id) {
    throw new Error(`TikTok OAuth: ${data.error ?? res.status} ${data.error_description ?? ''}`.trim());
  }
  const now = Date.now();
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? '',
    openId: data.open_id,
    expiresAt: new Date(now + (data.expires_in ?? 86_400) * 1000),
    refreshExpiresAt: new Date(now + (data.refresh_expires_in ?? 31_536_000) * 1000),
    scopes: (data.scope ?? '').split(',').filter(Boolean),
  };
}

export function tiktokExchangeCode(code: string, redirectUri: string): Promise<TiktokTokens> {
  return tokenRequest({ code, grant_type: 'authorization_code', redirect_uri: redirectUri });
}

export function tiktokRefresh(refreshToken: string): Promise<TiktokTokens> {
  return tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken });
}

/** Имя и @username аккаунта для панели и ссылок. Ошибки не пробрасываем — не критично. */
export async function tiktokUserInfo(accessToken: string): Promise<{ displayName: string | null; username: string | null }> {
  const get = async (fields: string) => {
    const res = await fetch(`${USER_URL}?fields=${fields}`, { headers: { Authorization: `Bearer ${accessToken}` } }).catch(() => null);
    if (!res?.ok) return null;
    return ((await res.json().catch(() => ({}))) as { data?: { user?: { display_name?: string; username?: string } } }).data?.user ?? null;
  };
  // username требует user.info.profile — если scope не выдан, берём хотя бы имя,
  // а username — из creator_info (доступен со scope video.publish).
  const user = (await get('open_id,display_name,username')) ?? (await get('open_id,display_name'));
  const username = user?.username ?? (await creatorUsername(accessToken));
  return { displayName: user?.display_name ?? null, username };
}

async function creatorUsername(accessToken: string): Promise<string | null> {
  const res = await fetch('https://open.tiktokapis.com/v2/post/publish/creator_info/query/', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
  }).catch(() => null);
  if (!res?.ok) return null;
  return ((await res.json().catch(() => ({}))) as { data?: { creator_username?: string } }).data?.creator_username ?? null;
}

export interface TiktokCreatorInfo {
  nickname: string;
  username: string | null;
  avatarUrl: string | null;
  privacyLevelOptions: string[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxVideoPostDurationSec: number;
}

/**
 * creator_info — запрашивается при каждом открытии экрана публикации (правила Direct Post).
 * Ошибка TikTok (напр. сейчас нельзя публиковать) — пробрасывается с кодом.
 */
export async function tiktokCreatorInfo(accessToken: string): Promise<TiktokCreatorInfo> {
  const res = await fetch('https://open.tiktokapis.com/v2/post/publish/creator_info/query/', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
  });
  const j = (await res.json().catch(() => ({}))) as {
    data?: {
      creator_nickname?: string;
      creator_username?: string;
      creator_avatar_url?: string;
      privacy_level_options?: string[];
      comment_disabled?: boolean;
      duet_disabled?: boolean;
      stitch_disabled?: boolean;
      max_video_post_duration_sec?: number;
    };
    error?: { code: string; message: string };
  };
  if (j.error && j.error.code !== 'ok') throw new Error(`TikTok: ${j.error.code} ${j.error.message ?? ''}`.trim());
  const d = j.data ?? {};
  return {
    nickname: d.creator_nickname ?? '',
    username: d.creator_username ?? null,
    avatarUrl: d.creator_avatar_url ?? null,
    privacyLevelOptions: d.privacy_level_options ?? [],
    commentDisabled: Boolean(d.comment_disabled),
    duetDisabled: Boolean(d.duet_disabled),
    stitchDisabled: Boolean(d.stitch_disabled),
    maxVideoPostDurationSec: d.max_video_post_duration_sec ?? 60,
  };
}

/** Ссылка на пост: с @username — каноническая, без него — короткая мобильная (редиректит). */
export function tiktokPostUrl(postId: string, username?: string | null): string {
  return username ? `https://www.tiktok.com/@${username}/video/${postId}` : `https://m.tiktok.com/v/${postId}.html`;
}
