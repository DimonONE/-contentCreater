/**
 * YouTube Shorts publisher (ТЗ 6.6). Резюмируемая загрузка videos.insert:
 * snippet.title (≤100), description, tags, categoryId, status.privacyStatus,
 * status.selfDeclaredMadeForKids=false, status.containsSyntheticMedia=true для ИИ-озвучки,
 * опциональный status.publishAt (нативное расписание).
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { Privacy, PublishResult, PublishStatus } from '@content-move/shared';
import type { Publisher, PublishInput } from '../types.js';

const UPLOAD = 'https://www.googleapis.com/upload/youtube/v3/videos';
const API = 'https://www.googleapis.com/youtube/v3';

const privacyMap: Record<Privacy, string> = {
  PUBLIC: 'public',
  PRIVATE: 'private',
  UNLISTED: 'unlisted',
};

export class YoutubePublisher implements Publisher {
  readonly name = 'youtube';
  readonly platform = 'YOUTUBE';

  async publish(input: PublishInput): Promise<PublishResult> {
    const description = `${input.description}\n\n#shorts`; // Short ≤ 3 мин → добавляем #shorts
    const metadata = {
      snippet: {
        title: input.title.slice(0, 100),
        description,
        tags: input.hashtags.map((h) => h.replace('#', '')),
        categoryId: '22',
      },
      status: {
        privacyStatus: input.publishAt ? 'private' : privacyMap[input.privacy],
        selfDeclaredMadeForKids: false,
        containsSyntheticMedia: input.isAiGenerated,
        ...(input.publishAt ? { publishAt: input.publishAt.toISOString() } : {}),
      },
    };

    const size = (await stat(input.videoPath)).size;
    // Шаг 1: инициировать резюмируемую сессию.
    const init = await fetch(
      `${UPLOAD}?uploadType=resumable&part=snippet,status`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${input.accessToken}`,
          'Content-Type': 'application/json',
          'X-Upload-Content-Length': String(size),
          'X-Upload-Content-Type': 'video/mp4',
        },
        body: JSON.stringify(metadata),
      },
    );
    if (!init.ok) throw new Error(`youtube init ${init.status}: ${await init.text()}`);
    const location = init.headers.get('location');
    if (!location) throw new Error('youtube: нет Location для резюмируемой загрузки');

    // Шаг 2: отправить байты (упрощённо — одним PUT; продакшн использует чанки с резюмом).
    const put = await fetch(location, {
      method: 'PUT',
      headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(size) },
      body: createReadStream(input.videoPath) as unknown as ReadableStream,
      duplex: 'half', // Node fetch требует duplex при стриме тела
    } as RequestInit & { duplex: 'half' });
    if (!put.ok) throw new Error(`youtube upload ${put.status}: ${await put.text()}`);
    const body = (await put.json()) as { id: string };
    return { externalId: body.id, url: `https://youtube.com/shorts/${body.id}` };
  }

  async checkStatus(externalId: string, accessToken: string): Promise<PublishStatus> {
    const res = await fetch(
      `${API}/videos?part=status,processingDetails&id=${externalId}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!res.ok) return { state: 'processing' };
    const data = (await res.json()) as {
      items: { status: { uploadStatus: string }; processingDetails?: { processingStatus: string } }[];
    };
    const item = data.items[0];
    if (!item) return { state: 'failed', error: 'not found' };
    if (item.status.uploadStatus === 'processed') {
      return { state: 'published', url: `https://youtube.com/shorts/${externalId}` };
    }
    if (item.status.uploadStatus === 'failed') return { state: 'failed', error: 'processing failed' };
    return { state: 'processing' };
  }

  async fetchStats(externalId: string, accessToken: string): Promise<Record<string, number>> {
    const res = await fetch(`${API}/videos?part=statistics&id=${externalId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = (await res.json()) as { items: { statistics: Record<string, string> }[] };
    const s = data.items[0]?.statistics ?? {};
    return {
      views: Number(s.viewCount ?? 0),
      likes: Number(s.likeCount ?? 0),
      comments: Number(s.commentCount ?? 0),
    };
  }
}
