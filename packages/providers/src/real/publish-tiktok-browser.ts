import { WorkerError, ErrorCode } from '@content-move/shared';
import type { PublishResult, PublishStatus } from '@content-move/shared';
import type { Publisher, PublishInput } from '../types.js';
import { TiktokPublisher, caption } from './publish-tiktok.js';
import { TikTokUploader } from './tiktok-uploader.js';

export class TiktokBrowserPublisher implements Publisher {
  readonly name = 'tiktok-browser';
  readonly platform = 'TIKTOK';

  private readonly uploader = new TikTokUploader();
  private readonly apiPublisher = new TiktokPublisher();

  async publish(input: PublishInput): Promise<PublishResult> {
    // Явно выбранные «Входящие» и отложенная публикация — только официальный API.
    if (input.tiktok?.mode === 'inbox' || (input.publishAt && input.publishAt.getTime() > Date.now())) {
      return this.viaApi(input);
    }

    // Фото-пост (мем): картинки уже скачаны воркером, метку ИИ загрузчик включает обязательно.
    if (input.imagePaths?.length) {
      const result = await this.uploader
        .uploadPhotos(input.accountExternalId, input.imagePaths, caption(input), { aiGenerated: input.isAiGenerated })
        .catch((e: unknown) => {
          throw WorkerError.fatal(
            ErrorCode.UPLOAD_FAILED,
            `${e instanceof Error ? e.message : String(e)}. Прежде чем повторять, проверьте профиль TikTok: пост мог уже выйти`,
          );
        });
      return { externalId: result.externalId, url: result.url };
    }

    // Пока не реализована проверка AI disclosure для роликов в интерфейсе TikTok,
    // AI-контент публикуем через официальный API.
    if (input.isAiGenerated) {
      return this.viaApi(input);
    }

    // Без автоповтора: Post мог сработать до ошибки, и повтор выложил бы ролик второй раз.
    const result = await this.uploader
      .uploadVideo(input.accountExternalId, input.videoPath, caption(input))
      .catch((e: unknown) => {
        throw WorkerError.fatal(
          ErrorCode.UPLOAD_FAILED,
          `${e instanceof Error ? e.message : String(e)}. Прежде чем повторять, проверьте профиль TikTok: ролик мог уже выйти`,
        );
      });

    return {
      externalId: result.externalId,
      url: result.url,
    };
  }

  /** Метка api_ — чтобы опрос статуса ушёл в официальный API, а не считал пост опубликованным. */
  private async viaApi(input: PublishInput): Promise<PublishResult> {
    const r = await this.apiPublisher.publish(input);
    return { ...r, externalId: `api_${r.externalId}` };
  }

  async checkStatus(
    externalId: string,
    accessToken: string,
    accountHandle?: string | null,
  ): Promise<PublishStatus> {
    // Selenium уже дождался подтверждения публикации и ссылки на пост.
    // Для проверки API-публикаций используем официальный адаптер.
    if (externalId.startsWith('api_')) {
      return this.apiPublisher.checkStatus(externalId.slice(4), accessToken, accountHandle);
    }

    if (externalId.startsWith('photo_')) {
      const id = externalId.slice(6);
      return {
        state: 'published',
        postId: id,
        url: accountHandle ? `https://www.tiktok.com/@${accountHandle}/photo/${id}` : `https://www.tiktok.com/photo/${id}`,
      };
    }

    return {
      state: 'published',
      postId: externalId,
      url: accountHandle
        ? `https://www.tiktok.com/@${accountHandle}/video/${externalId}`
        : `https://www.tiktok.com/video/${externalId}`,
    };
  }
}
