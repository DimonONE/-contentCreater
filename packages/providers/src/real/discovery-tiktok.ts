/**
 * TikTok discovery через сторонний провайдер данных (ТЗ 2, 6.1) — например Apify.
 * Официального коммерческого API поиска у TikTok нет (Research API — только для
 * академических). Конкретный провайдер выбирается в настройках.
 */
import { Platform, type CandidateVideo } from '@content-move/shared';
import type { DiscoveryContext, DiscoveryProvider, DiscoveryRuleInput } from '../types.js';
import { ytDlpInfo } from './download-ytdlp.js';

/**
 * Ручное добавление по ссылке: метаданные через yt-dlp (автор, просмотры, длительность) —
 * бесплатно и без API. Короткие ссылки vm.tiktok.com yt-dlp разворачивает сам.
 * Автор = username: по нему сопоставляем с белым списком.
 */
export async function resolveTiktokUrl(url: string): Promise<CandidateVideo | null> {
  if (!/tiktok\.com\//i.test(url)) return null;
  return resolveViaYtDlp(url);
}

/**
 * Метаданные любой ссылки (YouTube, TikTok…) через yt-dlp — без API-ключей площадок.
 * Автор = username/канал: по нему сопоставляем с белым списком.
 */
export async function resolveViaYtDlp(url: string): Promise<CandidateVideo | null> {
  const info = await ytDlpInfo(url).catch(() => null);
  if (!info?.id) return null;
  const tiktok = /tiktok\.com\//i.test(url);
  const username = (info.uploader ?? '').replace(/^@/, '');
  if (!tiktok) {
    return {
      platform: Platform.YOUTUBE,
      externalId: info.id,
      url: info.webpage_url ?? url,
      title: (info.title || 'Видео').slice(0, 200),
      channelName: info.channel || info.uploader || 'unknown',
      channelId: info.channel_id || info.uploader_id || 'unknown',
      views: info.view_count ?? 0,
      likes: info.like_count ?? 0,
      comments: info.comment_count ?? 0,
      durationS: Math.round(info.duration ?? 0),
      publishedAt: new Date((info.timestamp ?? Date.now() / 1000) * 1000).toISOString(),
      isCreativeCommons: /creative commons/i.test(info.license ?? ''),
      hasSpeech: true,
    };
  }
  return {
    platform: Platform.TIKTOK,
    externalId: info.id,
    url: info.webpage_url ?? url,
    title: (info.title || info.description || 'TikTok video').slice(0, 100),
    channelName: username || info.channel || 'unknown',
    channelId: info.uploader_id || username || 'unknown',
    views: info.view_count ?? 0,
    likes: info.like_count ?? 0,
    comments: info.comment_count ?? 0,
    durationS: Math.round(info.duration ?? 0),
    publishedAt: new Date((info.timestamp ?? Date.now() / 1000) * 1000).toISOString(),
    isCreativeCommons: false,
    hasSpeech: true,
  };
}

/** Без провайдера данных: автопоиска нет, только добавление по ссылке. */
export class TiktokManualDiscoveryProvider implements DiscoveryProvider {
  readonly name = 'tiktok-manual';

  async search(_rule: DiscoveryRuleInput, _ctx: DiscoveryContext): Promise<CandidateVideo[]> {
    throw new Error('Поиск в TikTok не настроен: задайте TIKTOK_DISCOVERY_PROVIDER=apify и токен Apify или добавляйте видео по ссылке');
  }

  resolveUrl(url: string): Promise<CandidateVideo | null> {
    return resolveTiktokUrl(url);
  }
}

export class ApifyTiktokDiscoveryProvider implements DiscoveryProvider {
  readonly name = 'apify';
  constructor(
    private readonly apiKey = process.env.TIKTOK_DISCOVERY_API_KEY ?? '',
    private readonly actor = process.env.APIFY_TIKTOK_ACTOR ?? 'clockworks~tiktok-scraper',
  ) {}

  async search(rule: DiscoveryRuleInput, _ctx: DiscoveryContext): Promise<CandidateVideo[]> {
    const res = await fetch(
      `https://api.apify.com/v2/acts/${this.actor}/run-sync-get-dataset-items?token=${this.apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Белый список — профили авторов, иначе поиск по ключевым словам.
        body: JSON.stringify(
          rule.channelIds
            ? { profiles: rule.channelIds, resultsPerPage: 30 }
            : { searchQueries: rule.keywords, resultsPerPage: 50, region: rule.region },
        ),
      },
    );
    if (!res.ok) throw new Error(`apify ${res.status}: ${await res.text()}`);
    const items = (await res.json()) as Array<{
      id: string;
      webVideoUrl: string;
      text: string;
      authorMeta: { name: string; id: string };
      playCount: number;
      diggCount: number;
      commentCount: number;
      videoMeta: { duration: number };
      createTimeISO: string;
    }>;
    return items.map((it) => ({
      platform: Platform.TIKTOK,
      externalId: it.id,
      url: it.webVideoUrl,
      title: it.text.slice(0, 100) || 'TikTok video',
      channelName: it.authorMeta.name,
      channelId: it.authorMeta.id,
      views: it.playCount ?? 0,
      likes: it.diggCount ?? 0,
      comments: it.commentCount ?? 0,
      durationS: it.videoMeta?.duration ?? 15,
      publishedAt: it.createTimeISO,
      isCreativeCommons: false,
      hasSpeech: true,
    }));
  }

  resolveUrl(url: string): Promise<CandidateVideo | null> {
    return resolveTiktokUrl(url);
  }
}
