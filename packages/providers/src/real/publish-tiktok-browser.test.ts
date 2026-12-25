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

  it('мем (фото) уходит через Chrome с обязательной меткой ИИ, ссылка — /photo/', async () => {
    vi.stubEnv('MOCK_PROVIDERS', 'false');
    const up = vi.spyOn(TikTokUploader.prototype, 'uploadPhotos').mockResolvedValue({ externalId: 'photo_42', url: 'u' });
    const pb = getPublisher('TIKTOK', 'browser');
    const r = await pb.publish({ ...input, imageUrls: ['https://x/m.jpg'], imagePaths: ['/m.jpg'], isAiGenerated: true });
    expect(up).toHaveBeenCalledWith('acc', ['/m.jpg'], 'D', { aiGenerated: true });
    expect(r.externalId).toBe('photo_42');
    expect((await pb.checkStatus('photo_42', 't', 'me')).url).toBe('https://www.tiktok.com/@me/photo/42');
  });

  it('режим «Входящие» — официальный API, id с меткой api_', async () => {
    vi.stubEnv('MOCK_PROVIDERS', 'false');
    const { TiktokPublisher } = await import('./publish-tiktok.js');
    vi.spyOn(TiktokPublisher.prototype, 'publish').mockResolvedValue({ externalId: 'p1', url: '' });
    const photos = vi.spyOn(TikTokUploader.prototype, 'uploadPhotos');
    const tiktok = { mode: 'inbox' as const, privacyLevel: '', allowComment: true, allowDuet: false, allowStitch: false } as PublishInput['tiktok'];
    const r = await getPublisher('TIKTOK', 'browser').publish({ ...input, imagePaths: ['/m.jpg'], imageUrls: ['u'], isAiGenerated: true, tiktok });
    expect(r.externalId).toBe('api_p1');
    expect(photos).not.toHaveBeenCalled();
  });
});
