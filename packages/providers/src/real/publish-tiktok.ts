/**
 * TikTok publisher (ТЗ 6.6). Content Posting API, Direct Post.
 * Перед постом — creator info (доступная приватность, макс. длительность).
 * source=FILE_UPLOAD (чанки) — не требует верификации домена. Затем опрос статуса.
 * Ошибки: spam_risk_too_many_posts → перенос; reached_active_user_cap /
 * unaudited_client_can_only_post_to_private_accounts → FATAL.
 */
import { readFile } from 'node:fs/promises';
import {
  ErrorCode,
  WorkerError,
  type PublishResult,
  type PublishStatus,
} from '@content-move/shared';
import type { CreatorInfo, Publisher, PublishInput } from '../types.js';

const API = 'https://open.tiktokapis.com/v2';

export class TiktokPublisher implements Publisher {
  readonly name = 'tiktok';
  readonly platform = 'TIKTOK';

  async getCreatorInfo(accessToken: string): Promise<CreatorInfo> {
    const res = await fetch(`${API}/post/publish/creator_info/query/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    });
    const data = (await res.json()) as {
      data?: { privacy_level_options?: string[]; max_video_post_duration_sec?: number };
    };
    return {
      privacyLevels: data.data?.privacy_level_options ?? ['SELF_ONLY'],
      maxDurationS: data.data?.max_video_post_duration_sec ?? 180,
    };
  }

  async publish(input: PublishInput): Promise<PublishResult> {
    const bytes = await readFile(input.videoPath);
    // Шаг 1: init Direct Post с source=FILE_UPLOAD.
    const init = await fetch(`${API}/post/publish/video/init/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${input.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_info: {
          title: `${input.title} ${input.hashtags.join(' ')}`.slice(0, 150),
          // До аудита приложения — только приватно (ТЗ 2).
          privacy_level: input.privacy === 'PUBLIC' ? 'PUBLIC_TO_EVERYONE' : 'SELF_ONLY',
          disable_comment: false,
          brand_content_toggle: false,
          is_aigc: input.isAiGenerated,
        },
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: bytes.length,
          chunk_size: bytes.length,
          total_chunk_count: 1,
        },
      }),
    });
    const initData = (await init.json()) as {
      data?: { publish_id: string; upload_url: string };
      error?: { code: string; message: string };
    };
    this.throwOnError(initData.error);
    const { publish_id, upload_url } = initData.data!;

    // Шаг 2: загрузка байтов.
    const put = await fetch(upload_url, {
      method: 'PUT',
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Range': `bytes 0-${bytes.length - 1}/${bytes.length}`,
      },
      body: bytes,
    });
    if (!put.ok) throw WorkerError.retryable(ErrorCode.UPLOAD_FAILED, `tiktok upload ${put.status}`);

    return { externalId: publish_id, url: '' };
  }

  async checkStatus(externalId: string, accessToken: string): Promise<PublishStatus> {
    const res = await fetch(`${API}/post/publish/status/fetch/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ publish_id: externalId }),
    });
    const data = (await res.json()) as {
      data?: { status: string; publicaly_available_post_id?: string[] };
      error?: { code: string; message: string };
    };
    this.throwOnError(data.error);
    const status = data.data?.status;
    if (status === 'PUBLISH_COMPLETE') {
      const postId = data.data?.publicaly_available_post_id?.[0];
      return { state: 'published', url: postId ? `https://www.tiktok.com/video/${postId}` : '' };
    }
    if (status === 'FAILED') return { state: 'failed', error: 'tiktok publish failed' };
    return { state: 'processing' };
  }

  private throwOnError(error?: { code: string; message: string }): void {
    if (!error || error.code === 'ok') return;
    switch (error.code) {
      case 'spam_risk_too_many_posts':
        throw WorkerError.retryable(ErrorCode.SPAM_RISK, error.message);
      case 'reached_active_user_cap':
        throw WorkerError.fatal(ErrorCode.ACTIVE_USER_CAP, error.message);
      case 'unaudited_client_can_only_post_to_private_accounts':
        throw WorkerError.fatal(ErrorCode.UNAUDITED_PRIVATE_ONLY, error.message);
      default:
        throw WorkerError.retryable(ErrorCode.UPLOAD_FAILED, `${error.code}: ${error.message}`);
    }
  }
}

/**
 * Резервный адаптер к аудированному стороннему сервису постинга (ТЗ 6.6).
 */
export class AggregatorPublisher implements Publisher {
  readonly name = 'aggregator';
  constructor(readonly platform: string, private readonly endpoint = process.env.AGGREGATOR_URL ?? '') {}

  async publish(input: PublishInput): Promise<PublishResult> {
    const res = await fetch(`${this.endpoint}/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, platform: this.platform, videoPath: undefined }),
    });
    if (!res.ok) throw WorkerError.retryable(ErrorCode.UPLOAD_FAILED, `aggregator ${res.status}`);
    const data = (await res.json()) as PublishResult;
    return data;
  }

  async checkStatus(externalId: string): Promise<PublishStatus> {
    const res = await fetch(`${this.endpoint}/status/${externalId}`);
    return (await res.json()) as PublishStatus;
  }
}
