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

export const TIKTOK_SCOPES = ['user.info.basic', 'video.upload', 'video.publish'];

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
  url.searchParams.set('scope', TIKTOK_SCOPES.join(','));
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

/** Имя аккаунта для панели. Ошибку не пробрасываем — имя не критично. */
export async function tiktokDisplayName(accessToken: string): Promise<string | null> {
  const res = await fetch(`${USER_URL}?fields=open_id,display_name`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  }).catch(() => null);
  if (!res?.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { data?: { user?: { display_name?: string } } };
  return data.data?.user?.display_name ?? null;
}
