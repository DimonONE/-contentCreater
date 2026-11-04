/**
 * Сид: оператор, настройки по умолчанию, по 2 аккаунта (ru/en) на платформу,
 * демо-правило поиска с min_views = 10 000 000.
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { DEFAULT_SETTINGS } from '@content-move/shared';
import { prisma } from './client.js';
import { decryptToken, encryptToken } from './crypto.js';

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const computed = scryptSync(password, salt, 64);
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}

async function main(): Promise<void> {
  const email = process.env.OPERATOR_EMAIL ?? 'operator@example.com';
  const password = process.env.OPERATOR_PASSWORD ?? 'change-me';

  // Пароль из .env — источник истины: если сменили OPERATOR_PASSWORD, обновляем хэш
  // (иначе остаётся пароль первого запуска, напр. дефолтный change-me).
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    await prisma.user.create({ data: { email, passwordHash: hashPassword(password) } });
  } else if (!verifyPassword(password, user.passwordHash)) {
    await prisma.user.update({ where: { email }, data: { passwordHash: hashPassword(password) } });
    console.log('Пароль оператора обновлён из OPERATOR_PASSWORD');
  }

  await prisma.setting.upsert({
    where: { key: 'app' },
    create: { key: 'app', value: DEFAULT_SETTINGS as object },
    update: {},
  });

  const accounts = [
    { platform: 'YOUTUBE', language: 'ru', timezone: 'Europe/Moscow', externalId: 'yt-ru-1' },
    { platform: 'YOUTUBE', language: 'en', timezone: 'America/New_York', externalId: 'yt-en-1' },
    { platform: 'TIKTOK', language: 'ru', timezone: 'Europe/Moscow', externalId: 'tt-ru-1' },
    { platform: 'TIKTOK', language: 'en', timezone: 'America/New_York', externalId: 'tt-en-1' },
  ] as const;

  for (const a of accounts) {
    // Демо-аккаунт уже есть, но его токены зашифрованы другим ENCRYPTION_KEY
    // (ключ сменили после первого seed) — перешифровываем, иначе публикация падает.
    const existing = await prisma.platformAccount.findUnique({
      where: { platform_externalId: { platform: a.platform, externalId: a.externalId } },
    });
    let staleTokens = false;
    if (existing?.accessTokenEnc) {
      try {
        decryptToken(existing.accessTokenEnc);
      } catch {
        staleTokens = true;
      }
    }

    await prisma.platformAccount.upsert({
      where: { platform_externalId: { platform: a.platform, externalId: a.externalId } },
      create: {
        platform: a.platform,
        language: a.language,
        displayName: `${a.platform} ${a.language.toUpperCase()}`,
        externalId: a.externalId,
        timezone: a.timezone,
        accessTokenEnc: encryptToken('mock-access-token'),
        refreshTokenEnc: encryptToken('mock-refresh-token'),
        expiresAt: new Date(Date.now() + 3600_000),
        scopes: a.platform === 'YOUTUBE' ? ['youtube.upload', 'youtube.readonly'] : ['video.publish'],
        status: 'ACTIVE',
        auditMode: 'PRIVATE_ONLY',
      },
      update: staleTokens
        ? {
            accessTokenEnc: encryptToken('mock-access-token'),
            refreshTokenEnc: encryptToken('mock-refresh-token'),
          }
        : {},
    });
  }

  await prisma.discoveryRule.upsert({
    where: { id: '00000000-0000-0000-0000-000000000001' },
    create: {
      id: '00000000-0000-0000-0000-000000000001',
      name: 'Вирусные ролики (демо)',
      platform: 'YOUTUBE',
      keywords: ['funny', 'viral', 'amazing'],
      region: 'US',
      language: 'en',
      minViews: 10_000_000,
      maxAgeDays: 365,
      minDurationS: 60,
      maxDurationS: 1800,
      cron: '0 */6 * * *',
      autoApprove: false,
      enabled: true,
    },
    update: {},
  });

  console.log('Seed завершён. Оператор:', email);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
