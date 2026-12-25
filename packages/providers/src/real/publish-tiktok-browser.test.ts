import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorKind } from '@content-move/shared';
import { getPublisher } from '../factory.js';
import type { PublishInput } from '../types.js';
import { TikTokUploader } from './tiktok-uploader.js';

const input: PublishInput = {
  platform: 'TIKTOK', accountExternalId: 'acc', accessToken: 't', videoPath: '/v.mp4', title: 'T', description: 'D',
  hashtags: [], privacy: 'PRIVATE', isAiGenerated: false,
};

describe('TikTok: публикация через браузер', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('via=browser выбирает Chrome независимо от TIKTOK_PUBLISHER, без via — по настройке', () => {
    vi.stubEnv('MOCK_PROVIDERS', 'false');
    vi.stubEnv('USE_AGGREGATOR', 'false');
    vi.stubEnv('TIKTOK_PUBLISHER', 'api');
    expect(getPublisher('TIKTOK', 'browser').name).toBe('tiktok-browser');
    expect(getPublisher('TIKTOK').name).toBe('tiktok');
    expect(getPublisher('YOUTUBE', 'browser').name).toBe('youtube');
  });

  it('ошибка загрузчика — фатальная: автоповтор мог бы выложить ролик дважды', async () => {
    vi.stubEnv('MOCK_PROVIDERS', 'false');
    const upload = vi.spyOn(TikTokUploader.prototype, 'uploadVideo').mockRejectedValue(new Error('нет ссылки'));
    await expect(getPublisher('TIKTOK', 'browser').publish(input)).rejects.toMatchObject({ kind: ErrorKind.FATAL });
    expect(upload).toHaveBeenCalledWith('acc', '/v.mp4', 'D');
  });
});
