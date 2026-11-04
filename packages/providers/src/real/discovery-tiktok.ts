/**
 * TikTok discovery через сторонний провайдер данных (ТЗ 2, 6.1) — например Apify.
 * Официального коммерческого API поиска у TikTok нет (Research API — только для
 * академических). Конкретный провайдер выбирается в настройках.
 */
import { Platform, type CandidateVideo } from '@content-move/shared';
import type { DiscoveryContext, DiscoveryProvider, DiscoveryRuleInput } from '../types.js';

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

  async resolveUrl(url: string): Promise<CandidateVideo | null> {
    const m = /video\/(\d+)/.exec(url);
    if (!m) return null;
    return {
      platform: Platform.TIKTOK,
      externalId: m[1]!,
      url,
      title: 'TikTok video',
      channelName: 'unknown',
      channelId: 'unknown',
      views: 0,
      likes: 0,
      comments: 0,
      durationS: 15,
      publishedAt: new Date().toISOString(),
      isCreativeCommons: false,
      hasSpeech: true,
    };
  }
}
