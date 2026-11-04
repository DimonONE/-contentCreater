/**
 * YouTube Data API discovery (ТЗ 6.1). Расход квоты считается через ctx.spendQuota:
 * search.list = 100, videos.list = 1 (пачками по 50). Дешёвая альтернатива —
 * videos.list?chart=mostPopular (1 единица).
 */
import { Platform, type CandidateVideo, type ChannelInput } from '@content-move/shared';
import type { DiscoveryContext, DiscoveryProvider, DiscoveryRuleInput, ResolvedChannel } from '../types.js';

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
  status?: { license?: string };
}

const VIDEO_PARTS = 'snippet,statistics,contentDetails,status';

/** Прямая ссылка на видеофайл (не YouTube/TikTok-страница). */
export function isDirectMediaUrl(url: string): boolean {
  return /^https?:\/\//.test(url) && /\.(mp4|mov|webm|mkv|m4v)(\?|$)/i.test(url);
}

/**
 * Ручное добавление файла по прямой ссылке (свой контент, открытые фильмы CC BY):
 * API площадок не нужны; длительность уточнит ffprobe после скачивания.
 */
export function resolveDirectMediaUrl(url: string): CandidateVideo | null {
  if (!isDirectMediaUrl(url)) return null;
  const name = decodeURIComponent(url.split('/').pop()?.split('?')[0] ?? 'source');
  return {
    platform: Platform.YOUTUBE,
    externalId: `direct-${Buffer.from(url).toString('base64url').slice(-40)}`,
    url,
    title: name,
    channelName: new URL(url).hostname,
    channelId: 'direct',
    views: 0,
    likes: 0,
    comments: 0,
    durationS: 0,
    publishedAt: new Date().toISOString(),
    isCreativeCommons: false,
    hasSpeech: true,
  };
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
    if (rule.channelIds) return this.searchChannels(rule, ctx);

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
    return this.details(search.items.map((i) => i.id.videoId).filter(Boolean), ctx);
  }

  /**
   * Белый список: последние загрузки каждого канала через плейлист uploads (UU…) —
   * 1 единица квоты на канал вместо 100 за search.list. Ключевые слова, если заданы,
   * фильтруют по названию.
   */
  private async searchChannels(rule: DiscoveryRuleInput, ctx: DiscoveryContext): Promise<CandidateVideo[]> {
    const ids: string[] = [];
    for (const channelId of rule.channelIds ?? []) {
      if (!channelId.startsWith('UC')) continue;
      await ctx.spendQuota(1); // playlistItems.list
      const uploads = await this.get<{ items: { contentDetails: { videoId: string } }[] }>('playlistItems', {
        part: 'contentDetails',
        playlistId: `UU${channelId.slice(2)}`,
        maxResults: '50',
      }).catch(() => ({ items: [] }));
      ids.push(...uploads.items.map((i) => i.contentDetails.videoId));
    }
    const words = rule.keywords.map((k) => k.toLowerCase()).filter(Boolean);
    const all = await this.details(ids, ctx);
    return words.length ? all.filter((c) => words.some((w) => c.title.toLowerCase().includes(w))) : all;
  }

  /** videos.list пачками по 50 (1 единица за пачку). */
  private async details(ids: string[], ctx: DiscoveryContext): Promise<CandidateVideo[]> {
    const out: CandidateVideo[] = [];
    for (let i = 0; i < ids.length; i += 50) {
      await ctx.spendQuota(1);
      const res = await this.get<{ items: VideoItem[] }>('videos', { part: VIDEO_PARTS, id: ids.slice(i, i + 50).join(',') });
      out.push(...res.items.map((v) => this.toCandidate(v, `https://youtube.com/watch?v=${v.id}`)));
    }
    return out;
  }

  private toCandidate(v: VideoItem, url: string): CandidateVideo {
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
      // Лицензия из самого видео, а не из фильтра поиска.
      isCreativeCommons: v.status?.license === 'creativeCommon',
      hasSpeech: true,
    };
  }

  async resolveChannel(input: ChannelInput): Promise<ResolvedChannel | null> {
    const res = await this.get<{ items?: { id: string; snippet: { title: string } }[] }>('channels', {
      part: 'snippet',
      ...(input.kind === 'id' ? { id: input.value } : { forHandle: `@${input.value}` }),
    });
    const ch = res.items?.[0];
    return ch ? { channelId: ch.id, channelName: ch.snippet.title } : null;
  }

  async resolveUrl(url: string): Promise<CandidateVideo | null> {
    const m = /[?&]v=([\w-]+)/.exec(url) ?? /youtu\.be\/([\w-]+)/.exec(url);
    if (!m) return resolveDirectMediaUrl(url);
    const details = await this.get<{ items: VideoItem[] }>('videos', { part: VIDEO_PARTS, id: m[1]! });
    const v = details.items[0];
    return v ? this.toCandidate(v, url) : null;
  }
}
