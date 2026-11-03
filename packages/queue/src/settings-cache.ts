/**
 * Кэш настроек в Redis (ТЗ 10.2): воркеры читают настройки из Redis, кэш
 * инвалидируется при PUT /settings. При промахе — читаем БД и заполняем кэш.
 */
import { prisma } from '@content-move/db';
import { DEFAULT_SETTINGS, settingsSchema, type Settings } from '@content-move/shared';
import { getRedis } from './redis.js';

const CACHE_KEY = 'settings:app';
const TTL_SEC = 300;

export async function loadSettings(): Promise<Settings> {
  const cached = await getRedis().get(CACHE_KEY);
  if (cached) {
    try {
      return settingsSchema.parse(JSON.parse(cached));
    } catch {
      /* падаем в чтение БД */
    }
  }
  const row = await prisma.setting.findUnique({ where: { key: 'app' } });
  const settings = row ? settingsSchema.parse(row.value) : DEFAULT_SETTINGS;
  await getRedis().set(CACHE_KEY, JSON.stringify(settings), 'EX', TTL_SEC);
  return settings;
}

export async function saveSettings(settings: Settings): Promise<Settings> {
  const parsed = settingsSchema.parse(settings);
  await prisma.setting.upsert({
    where: { key: 'app' },
    create: { key: 'app', value: parsed as object },
    update: { value: parsed as object },
  });
  await invalidateSettings();
  return parsed;
}

export async function invalidateSettings(): Promise<void> {
  await getRedis().del(CACHE_KEY);
}
