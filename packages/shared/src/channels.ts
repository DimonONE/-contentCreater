/**
 * Белый список каналов: разбор ввода оператора и сопоставление источника с каналом.
 * YouTube идентифицируем по channelId (UC…), TikTok — по username (без @, lower-case),
 * т.к. провайдеры данных TikTok надёжно отдают именно его.
 */
import { Platform } from './enums.js';

export type ChannelInput = { kind: 'id'; value: string } | { kind: 'handle'; value: string };

/** Ссылка / @handle / ID → что именно ввели. null — не похоже на канал. */
export function parseChannelInput(platform: string, raw: string): ChannelInput | null {
  const input = raw.trim();
  if (!input) return null;
  if (platform === Platform.TIKTOK) {
    const m = /tiktok\.com\/@([\w.-]+)/i.exec(input) ?? /^@?([\w.-]+)$/.exec(input);
    return m ? { kind: 'id', value: m[1]!.toLowerCase() } : null;
  }
  const byId = /youtube\.com\/channel\/(UC[\w-]{22})/i.exec(input) ?? /^(UC[\w-]{22})$/.exec(input);
  if (byId) return { kind: 'id', value: byId[1]! };
  const byHandle = /youtube\.com\/@([\w.-]+)/i.exec(input) ?? /^@?([\w.-]+)$/.exec(input);
  return byHandle ? { kind: 'handle', value: byHandle[1]! } : null;
}

/** Ключ канала источника для сравнения с allowed_channels.channelId. */
export function sourceChannelKeys(platform: string, channelId: string, channelName: string): string[] {
  if (platform === Platform.TIKTOK) {
    return [channelId, channelName].map((v) => v.replace(/^@/, '').toLowerCase());
  }
  return [channelId];
}

export function findAllowedChannel<T extends { platform: string; channelId: string }>(
  allowed: T[],
  src: { platform: string; channelId: string; channelName: string },
): T | undefined {
  const keys = sourceChannelKeys(src.platform, src.channelId, src.channelName);
  return allowed.find((a) => a.platform === src.platform && keys.includes(a.channelId));
}
