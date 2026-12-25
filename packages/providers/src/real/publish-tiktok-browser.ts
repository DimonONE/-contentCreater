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
    // Фото-публикации пока оставляем существующему API-адаптеру.
    if (input.imageUrls?.length) {
      return this.apiPublisher.publish(input);
    }

    // Для отложенной публикации используем API.
    if (input.publishAt && input.publishAt.getTime() > Date.now()) {
      return this.apiPublisher.publish(input);
    }

    // Пока не реализована проверка AI disclosure в интерфейсе TikTok,
    // AI-контент публикуем через официальный API.
    if (input.isAiGenerated) {
      return this.apiPublisher.publish(input);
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

    return {
      state: 'published',
      postId: externalId,
      url: accountHandle
        ? `https://www.tiktok.com/@${accountHandle}/video/${externalId}`
        : `https://www.tiktok.com/video/${externalId}`,
    };
  }
}
