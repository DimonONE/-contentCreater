import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorKind } from '@content-move/shared';
import { getPublisher } from '../factory.js';
import type { PublishInput } from '../types.js';
import { TiktokPublisher } from './publish-tiktok.js';

const dir = mkdtempSync(join(tmpdir(), 'cm-auto-'));
const videoPath = join(dir, 'v.mp4');
writeFileSync(videoPath, 'video');
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const input: PublishInput = {
  jobId: 'j1', platform: 'TIKTOK', accountExternalId: 'acc', accessToken: 't', videoPath, title: 'T', description: 'D',
  hashtags: [], privacy: 'PRIVATE', isAiGenerated: false,
};
const browser = () => getPublisher('TIKTOK', 'browser');
const respond = (body: unknown, status = 200) => {
  const f = vi.fn(async (_url: string, _init: RequestInit) => Response.json(body, { status }));
  vi.stubGlobal('fetch', f);
  return f;
};

describe('TikTok: публикация через Chrome', () => {
  beforeEach(() => {
    vi.stubEnv('MOCK_PROVIDERS', 'false');
    vi.stubEnv('USE_AGGREGATOR', 'false');
    vi.stubEnv('TIKTOK_PUBLISHER', 'api');
    vi.stubEnv('TIKTOK_AUTOMATION_URL', 'http://auto:8000');
    vi.stubEnv('TIKTOK_AUTOMATION_TOKEN', 'secret');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('via=browser выбирает Chrome независимо от TIKTOK_PUBLISHER, без via — по настройке', () => {
    expect(browser().name).toBe('tiktok-browser');
    expect(getPublisher('TIKTOK').name).toBe('tiktok');
    expect(getPublisher('YOUTUBE', 'browser').name).toBe('youtube');
  });

  it('передаёт видео, подпись и jobId с токеном в заголовке', async () => {
    const f = respond({ jobId: 'j1', status: 'queued' }, 202);
    await expect(browser().publish(input)).resolves.toEqual({ externalId: 'browser:j1', url: '' });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('http://auto:8000/publish');
    expect(init.headers).toEqual({ Authorization: 'Bearer secret' });
    const form = init.body as FormData;
    expect(JSON.parse(String(form.get('job')))).toEqual({ jobId: 'j1', accountId: 'acc', caption: 'D', settings: null });
    expect(await (form.get('video') as File).text()).toBe('video');
  });

  it('мемы и ролики с меткой ИИ идут через официальный API', async () => {
    const api = vi.spyOn(TiktokPublisher.prototype, 'publish').mockResolvedValue({ externalId: 'v_pub', url: '' });
    await browser().publish({ ...input, imageUrls: ['https://x/1.jpg'] });
    await browser().publish({ ...input, isAiGenerated: true });
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('статус API-публикации спрашивается у API, а не считается успехом', async () => {
    const api = vi.spyOn(TiktokPublisher.prototype, 'checkStatus').mockResolvedValue({ state: 'failed', error: 'x' });
    expect((await browser().checkStatus('v_pub~1', 't')).state).toBe('failed');
    expect(api).toHaveBeenCalled();
  });

  it.each([
    [{ status: 'queued' }, 'processing'],
    [{ status: 'processing' }, 'processing'],
    [{ status: 'completed', externalId: '5', url: 'https://www.tiktok.com/@u/video/5' }, 'published'],
    [{ status: 'completed', externalId: null, url: null }, 'failed'],
    [{ status: 'unknown', errorMessage: 'проверьте профиль' }, 'failed'],
    [{ status: 'failed', errorMessage: 'нет входа' }, 'failed'],
  ])('статус задания %o → %s', async (job, state) => {
    respond(job);
    expect((await browser().checkStatus('browser:j1', 't')).state).toBe(state);
  });

  it('недоступный сервис: отправку повторяем, опрос продолжаем', async () => {
    vi.stubGlobal('fetch', async () => Promise.reject(new Error('ECONNREFUSED')));
    await expect(browser().publish(input)).rejects.toMatchObject({ kind: ErrorKind.RETRYABLE });
    expect((await browser().checkStatus('browser:j1', 't')).state).toBe('processing');
  });

  it('осознанный отказ сервиса не повторяем', async () => {
    respond({ detail: { errorCode: 'UPLOADER_UNAVAILABLE', errorMessage: 'файл пуст' } }, 503);
    await expect(browser().publish(input)).rejects.toMatchObject({ kind: ErrorKind.FATAL, message: 'файл пуст' });
  });
});
