/**
 * Публикация роликов TikTok через Chrome (сервис tiktok-automation). Воркер только передаёт
 * видео и сразу освобождается; результат узнаёт publish.poll через checkStatus.
 */
import { openAsBlob } from 'node:fs';
import {
  ErrorCode,
  ErrorKind,
  WorkerError,
  type PublishResult,
  type PublishStatus,
} from '@content-move/shared';
import type { Publisher, PublishInput } from '../types.js';
import { caption, TiktokPublisher } from './publish-tiktok.js';
import { automationJob, automationPublish } from './tiktok-automation.js';

/** По приставке externalId видно, что статус спрашивать у tiktok-automation, а не у API TikTok. */
export const BROWSER_JOB_PREFIX = 'browser:';

export class TiktokBrowserPublisher implements Publisher {
  readonly name = 'tiktok-browser';
  readonly platform = 'TIKTOK';

  private readonly api = new TiktokPublisher();

  async publish(input: PublishInput): Promise<PublishResult> {
    if (!input.jobId)
      throw WorkerError.fatal(
        ErrorCode.UNKNOWN,
        'нет jobId — публикация через Chrome без него небезопасна',
      );

    const job = await automationPublish(
      {
        jobId: input.jobId,
        accountId: input.accountExternalId,
        caption: caption(input),
        settings: input.tiktok ?? null,
      },
      await openAsBlob(input.videoPath, { type: 'video/mp4' }),
    );
    return { externalId: `${BROWSER_JOB_PREFIX}${job.jobId}`, url: '' };
  }

  async checkStatus(
    externalId: string,
    accessToken: string,
    accountHandle?: string | null,
  ): Promise<PublishStatus> {
    if (!externalId.startsWith(BROWSER_JOB_PREFIX))
      return this.api.checkStatus(externalId, accessToken, accountHandle);
    let job;
    try {
      job = await automationJob(externalId.slice(BROWSER_JOB_PREFIX.length));
    } catch (e) {
      // Сервис перезапускается — это не отказ TikTok: спросим позже (число опросов ограничено).
      if (e instanceof WorkerError && e.kind === ErrorKind.RETRYABLE)
        return { state: 'processing' };
      return {
        state: 'failed',
        error: `${(e as Error).message}. Проверьте профиль TikTok, прежде чем повторять`,
      };
    }
    if (job.status === 'queued' || job.status === 'processing') return { state: 'processing' };
    if (job.status === 'completed' && job.externalId && job.url)
      return { state: 'published', postId: job.externalId, url: job.url };
    return {
      state: 'failed',
      error:
        job.errorMessage ??
        'Chrome не подтвердил публикацию. Проверьте профиль TikTok, прежде чем повторять',
    };
  }
}
