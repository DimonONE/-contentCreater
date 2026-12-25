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
import { tiktokPostUrl } from './tiktok-oauth.js';

const API = 'https://open.tiktokapis.com/v2';

// Правила загрузки чанками (Content Posting API, media transfer guide):
// файл < 5 МБ — одним куском; иначе куски 5–64 МБ, count = floor(size / chunk),
// последний кусок забирает остаток (до 128 МБ).
const MIN_CHUNK = 5 * 1024 * 1024;
const CHUNK = 10 * 1024 * 1024;

export function planChunks(size: number): { chunkSize: number; count: number } {
  if (size < MIN_CHUNK) return { chunkSize: size, count: 1 };
  const chunkSize = Math.min(CHUNK, size);
  return { chunkSize, count: Math.max(1, Math.floor(size / chunkSize)) };
}

/** Уровень приватности — только из разрешённых аккаунту (у неаудированного приложения — SELF_ONLY). */
export function pickPrivacy(privacy: string, allowed: string[]): string {
  const wanted = privacy === 'PUBLIC' ? 'PUBLIC_TO_EVERYONE' : 'SELF_ONLY';
  if (allowed.includes(wanted)) return wanted;
  return allowed.includes('SELF_ONLY') ? 'SELF_ONLY' : (allowed[0] ?? 'SELF_ONLY');
}

/** Подпись TikTok — до 2200 символов: описание (с атрибуцией и хэштегами) или заголовок + хэштеги. */
export function caption(input: Pick<PublishInput, 'title' | 'description' | 'hashtags'>): string {
  const text = input.description?.trim() || `${input.title} ${input.hashtags.join(' ')}`;
  return [...text].slice(0, 2200).join('');
}

/** Тело запроса фото-поста. Фото TikTok забирает сам по ссылке (PULL_FROM_URL), загрузки файлом нет. */
export function photoPostBody(input: Pick<PublishInput, 'title' | 'description' | 'hashtags' | 'imageUrls' | 'isAiGenerated'>, t: NonNullable<PublishInput['tiktok']>) {
  const text = { title: input.title.slice(0, 90), description: caption(input) };
  const inbox = t.mode === 'inbox';
  return {
    media_type: 'PHOTO',
    post_mode: inbox ? 'MEDIA_UPLOAD' : 'DIRECT_POST',
    is_aigc: input.isAiGenerated,
    post_info: inbox
      ? text
      : {
          ...text,
          privacy_level: t.privacyLevel,
          disable_comment: !t.allowComment,
          auto_add_music: t.autoMusic !== false,
          brand_content_toggle: t.brandedContent,
          brand_organic_toggle: t.brandOrganic,
        },
    source_info: { source: 'PULL_FROM_URL', photo_images: input.imageUrls ?? [], photo_cover_index: 0 },
  };
}

export class TiktokPublisher implements Publisher {
  readonly name = 'tiktok';
  readonly platform = 'TIKTOK';

  async getCreatorInfo(accessToken: string): Promise<CreatorInfo> {
    const res = await fetch(`${API}/post/publish/creator_info/query/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
    });
    const data = (await res.json().catch(() => ({}))) as {
      data?: { privacy_level_options?: string[]; max_video_post_duration_sec?: number };
      error?: { code: string; message: string };
    };
    this.throwOnError(data.error);
    return {
      privacyLevels: data.data?.privacy_level_options ?? ['SELF_ONLY'],
      maxDurationS: data.data?.max_video_post_duration_sec ?? 180,
    };
  }

  async publish(input: PublishInput): Promise<PublishResult> {
    // Без явного выбора пользователя на экране публикации в TikTok не отправляем (правила Direct Post).
    const t = input.tiktok;
    if (!t) {
      throw WorkerError.fatal(ErrorCode.UPLOAD_FAILED, 'Публикация в TikTok не подтверждена — откройте её и нажмите «Настроить и опубликовать в TikTok»');
    }
    if (input.imageUrls?.length) return this.publishPhoto(input, t);
    const bytes = await readFile(input.videoPath);
    // Свежий creator_info: выбранная приватность должна быть всё ещё доступна.
    const creator = await this.getCreatorInfo(input.accessToken);
    if (!creator.privacyLevels.includes(t.privacyLevel)) {
      throw WorkerError.fatal(ErrorCode.UPLOAD_FAILED, `Выбранная видимость «${t.privacyLevel}» сейчас недоступна для аккаунта — выберите заново`);
    }
    const chunks = planChunks(bytes.length);

    // Шаг 1: init Direct Post с source=FILE_UPLOAD (верификация домена не нужна).
    const init = await fetch(`${API}/post/publish/video/init/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${input.accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({
        post_info: {
          title: caption(input),
          privacy_level: t.privacyLevel,
          disable_comment: !t.allowComment,
          disable_duet: !t.allowDuet,
          disable_stitch: !t.allowStitch,
          brand_content_toggle: t.brandedContent,
          brand_organic_toggle: t.brandOrganic,
          is_aigc: input.isAiGenerated,
        },
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: bytes.length,
          chunk_size: chunks.chunkSize,
          total_chunk_count: chunks.count,
        },
      }),
    });
    const initData = (await init.json().catch(() => ({}))) as {
      data?: { publish_id: string; upload_url: string };
      error?: { code: string; message: string };
    };
    this.throwOnError(initData.error);
    if (!initData.data) throw WorkerError.retryable(ErrorCode.UPLOAD_FAILED, `tiktok init ${init.status}`);
    const { publish_id, upload_url } = initData.data;

    // Шаг 2: загрузка байтов по чанкам (последний забирает остаток).
    for (let i = 0; i < chunks.count; i += 1) {
      const start = i * chunks.chunkSize;
      const end = i === chunks.count - 1 ? bytes.length - 1 : start + chunks.chunkSize - 1;
      const put = await fetch(upload_url, {
        method: 'PUT',
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Length': String(end - start + 1),
          'Content-Range': `bytes ${start}-${end}/${bytes.length}`,
        },
        body: bytes.subarray(start, end + 1),
      });
      if (!put.ok) throw WorkerError.retryable(ErrorCode.UPLOAD_FAILED, `tiktok upload chunk ${i + 1}/${chunks.count}: ${put.status}`);
    }

    return { externalId: publish_id, url: '' };
  }

  private async publishPhoto(input: PublishInput, t: NonNullable<PublishInput['tiktok']>): Promise<PublishResult> {
    if (t.mode !== 'inbox') {
      const creator = await this.getCreatorInfo(input.accessToken);
      if (!creator.privacyLevels.includes(t.privacyLevel)) {
        throw WorkerError.fatal(ErrorCode.UPLOAD_FAILED, `Выбранная видимость «${t.privacyLevel}» сейчас недоступна для аккаунта — выберите заново`);
      }
    }
    const res = await fetch(`${API}/post/publish/content/init/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${input.accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify(photoPostBody(input, t)),
    });
    const data = (await res.json().catch(() => ({}))) as { data?: { publish_id?: string }; error?: { code: string; message: string } };
    this.throwOnError(data.error);
    if (!data.data?.publish_id) throw WorkerError.retryable(ErrorCode.UPLOAD_FAILED, `tiktok photo init ${res.status}`);
    return { externalId: data.data.publish_id, url: '' };
  }

  async checkStatus(externalId: string, accessToken: string, accountHandle?: string | null): Promise<PublishStatus> {
    // api_ — метка браузерного публикатора (TIKTOK_PUBLISHER=browser); после переключения на api тоже понимаем.
    if (externalId.startsWith('api_')) externalId = externalId.slice(4);
    const res = await fetch(`${API}/post/publish/status/fetch/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ publish_id: externalId }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      data?: { status: string; fail_reason?: string; publicaly_available_post_id?: (string | number)[] };
      error?: { code: string; message: string };
    };
    this.throwOnError(data.error);
    const status = data.data?.status;
    if (status === 'PUBLISH_COMPLETE') {
      // ID поста есть только у публичных постов; у приватных (SELF_ONLY) ссылки нет.
      const postId = data.data?.publicaly_available_post_id?.[0];
      return postId
        ? { state: 'published', postId: String(postId), url: tiktokPostUrl(String(postId), accountHandle) }
        : { state: 'published', url: '' };
    }
    // Режим «во входящие»: дальше пост оформляет пользователь в приложении TikTok.
    if (status === 'SEND_TO_USER_INBOX') return { state: 'published', url: '' };
    if (status === 'FAILED') return { state: 'failed', error: `TikTok: ${data.data?.fail_reason ?? 'публикация не прошла'}` };
    return { state: 'processing' };
  }

  private throwOnError(error?: { code: string; message: string }): void {
    if (!error || error.code === 'ok') return;
    // Понятные тексты для оператора + код TikTok в скобках для поиска в документации.
    const msg = (text: string) => `${text} (TikTok: ${error.code})`;
    switch (error.code) {
      case 'unaudited_client_can_only_post_to_private_accounts':
        throw WorkerError.fatal(
          ErrorCode.UNAUDITED_PRIVATE_ONLY,
          msg('Пока приложение не прошло аудит TikTok, публиковать можно только в закрытый аккаунт. В TikTok: Профиль → ☰ → Настройки и конфиденциальность → Конфиденциальность → «Закрытый аккаунт», затем «Повторить»'),
        );
      case 'spam_risk_too_many_posts':
      case 'spam_risk_user_banned_from_posting':
        throw WorkerError.retryable(ErrorCode.SPAM_RISK, msg('TikTok ограничил частоту публикаций для аккаунта — повторим позже'));
      case 'reached_active_user_cap':
        throw WorkerError.fatal(ErrorCode.ACTIVE_USER_CAP, msg('Достигнут лимит пользователей неаудированного приложения TikTok на сегодня'));
      case 'access_token_invalid':
      case 'scope_not_authorized':
        throw WorkerError.fatal(ErrorCode.TOKEN_REVOKED, msg('Доступ к аккаунту TikTok недействителен — переподключите аккаунт в «Аккаунтах»'));
      case 'url_ownership_unverified':
        throw WorkerError.fatal(
          ErrorCode.UPLOAD_FAILED,
          msg('TikTok не считает адрес панели подтверждённым. В developers.tiktok.com → приложение → Content Posting API → Verify domains добавьте URL prefix панели (для песочницы — отдельно)'),
        );
      case 'spam_risk_too_many_pending_share':
        throw WorkerError.fatal(ErrorCode.SPAM_RISK, msg('Во входящих TikTok уже 5 неопубликованных постов за сутки — сначала опубликуйте их'));
      case 'privacy_level_option_mismatch':
      case 'invalid_params':
        throw WorkerError.fatal(ErrorCode.UPLOAD_FAILED, msg(`TikTok отклонил параметры поста: ${error.message}`));
      default:
        throw WorkerError.retryable(ErrorCode.UPLOAD_FAILED, msg(error.message || 'ошибка публикации'));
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
