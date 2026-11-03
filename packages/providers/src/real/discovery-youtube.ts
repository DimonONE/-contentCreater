/**
 * YouTube Data API discovery (ТЗ 6.1). Расход квоты считается через ctx.spendQuota:
 * search.list = 100, videos.list = 1 (пачками по 50). Дешёвая альтернатива —
 * videos.list?chart=mostPopular (1 единица).
 */
import { Platform, type CandidateVideo } from '@content-move/shared';
import type { DiscoveryContext, DiscoveryProvider, DiscoveryRuleInput } from '../types.js';

const API = 'https://www.googleapis.com/youtube/v3';

interface SearchItem {
  id: { videoId: string };
  snippet: { channelId: string; channelTitle: string; title: string; publishedAt: string };
}
interface VideoItem {
  id: string;
  snippet: { title: string; channelId: string; channelTitle: string; publishedAt: string };
  statistics: { viewCount?: string; likeCount?: string; commentCount?: string };
  contentDetails: { duration: string };
}

function parseIso8601Duration(d: string): number {
  const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(d);
  if (!m) return 0;
  return (+(m[1] ?? 0)) * 3600 + (+(m[2] ?? 0)) * 60 + +(m[3] ?? 0);
}

export class YoutubeDiscoveryProvider implements DiscoveryProvider {
  readonly name = 'youtube';
  constructor(private readonly apiKey = process.env.YOUTUBE_API_KEY ?? '') {}

  private async get<T>(path: string, params: Record<string, string>): Promise<T> {
    const url = new URL(`${API}/${path}`);
    url.searchParams.set('key', this.apiKey);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`youtube ${path} ${res.status}: ${await res.text()}`);
    return res.json() as Promise<T>;
  }

  async search(rule: DiscoveryRuleInput, ctx: DiscoveryContext): Promise<CandidateVideo[]> {
    const publishedAfter = new Date(Date.now() - rule.maxAgeDays * 86_400_000).toISOString();
    await ctx.spendQuota(100); // search.list
    const search = await this.get<{ items: SearchItem[] }>('search', {
      part: 'snippet',
      type: 'video',
      order: 'viewCount',
      maxResults: '50',
      q: rule.keywords.join(' '),
      regionCode: rule.region,
      relevanceLanguage: rule.language,
      publishedAfter,
      ...(rule.licenseFilter === 'creativeCommon' ? { videoLicense: 'creativeCommon' } : {}),
    });

    const ids = search.items.map((i) => i.id.videoId).filter(Boolean);
    if (ids.length === 0) return [];

    await ctx.spendQuota(1); // videos.list пачкой (1 единица)
    const details = await this.get<{ items: VideoItem[] }>('videos', {
      part: 'snippet,statistics,contentDetails',
      id: ids.join(','),
    });

    return details.items.map((v) => {
      const durationS = parseIso8601Duration(v.contentDetails.duration);
      return {
        platform: Platform.YOUTUBE,
        externalId: v.id,
        url: `https://youtube.com/watch?v=${v.id}`,
        title: v.snippet.title,
        channelName: v.snippet.channelTitle,
        channelId: v.snippet.channelId,
        views: Number(v.statistics.viewCount ?? 0),
        likes: Number(v.statistics.likeCount ?? 0),
        comments: Number(v.statistics.commentCount ?? 0),
        durationS,
        publishedAt: v.snippet.publishedAt,
        isCreativeCommons: rule.licenseFilter === 'creativeCommon',
        hasSpeech: true,
      } satisfies CandidateVideo;
    });
  }

  async resolveUrl(url: string): Promise<CandidateVideo | null> {
    const m = /[?&]v=([\w-]+)/.exec(url) ?? /youtu\.be\/([\w-]+)/.exec(url);
    if (!m) {
      // Прямая ссылка на медиафайл — ручное добавление источника без YouTube API.
      if (/^https?:\/\//.test(url) && /\.(mp4|mov|webm|mkv|m4v)(\?|$)/i.test(url)) {
        const name = url.split('/').pop()?.split('?')[0] ?? 'source';
        return {
          platform: Platform.YOUTUBE,
          externalId: `direct-${Buffer.from(url).toString('base64url').slice(0, 24)}`,
          url,
          title: name,
          channelName: 'manual',
          channelId: 'manual',
          views: 0,
          likes: 0,
          comments: 0,
          durationS: 0,
          publishedAt: new Date(0).toISOString(),
          isCreativeCommons: false,
          hasSpeech: true,
        };
      }
      return null;
    }
    const id = m[1]!;
    const details = await this.get<{ items: VideoItem[] }>('videos', {
      part: 'snippet,statistics,contentDetails',
      id,
    });
    const v = details.items[0];
    if (!v) return null;
    return {
      platform: Platform.YOUTUBE,
      externalId: v.id,
      url,
      title: v.snippet.title,
      channelName: v.snippet.channelTitle,
      channelId: v.snippet.channelId,
      views: Number(v.statistics.viewCount ?? 0),
      likes: Number(v.statistics.likeCount ?? 0),
      comments: Number(v.statistics.commentCount ?? 0),
      durationS: parseIso8601Duration(v.contentDetails.duration),
      publishedAt: v.snippet.publishedAt,
      isCreativeCommons: false,
      hasSpeech: true,
    };
  }
}
