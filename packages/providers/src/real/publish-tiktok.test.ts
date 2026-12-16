import { describe, expect, it } from 'vitest';
import { caption, photoPostBody, pickPrivacy, planChunks } from './publish-tiktok.js';

const MB = 1024 * 1024;

describe('TikTok: чанки загрузки', () => {
  it('меньше 5 МБ — одним куском', () => {
    expect(planChunks(3 * MB)).toEqual({ chunkSize: 3 * MB, count: 1 });
  });
  it('крупный файл — куски по 10 МБ, остаток уходит в последний', () => {
    expect(planChunks(25 * MB)).toEqual({ chunkSize: 10 * MB, count: 2 });
    expect(planChunks(7 * MB)).toEqual({ chunkSize: 7 * MB, count: 1 });
  });
});

describe('TikTok: приватность и подпись', () => {
  it('неаудированное приложение — только SELF_ONLY, даже если просили PUBLIC', () => {
    expect(pickPrivacy('PUBLIC', ['SELF_ONLY'])).toBe('SELF_ONLY');
    expect(pickPrivacy('PUBLIC', ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'])).toBe('PUBLIC_TO_EVERYONE');
    expect(pickPrivacy('PRIVATE', ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'])).toBe('SELF_ONLY');
  });
  it('подпись — описание с атрибуцией, не длиннее 2200 символов', () => {
    expect(caption({ title: 'T', description: 'Описание\nАвтор: x', hashtags: ['#a'] })).toBe('Описание\nАвтор: x');
    expect(caption({ title: 'T', description: '', hashtags: ['#a', '#b'] })).toBe('T #a #b');
    expect([...caption({ title: '', description: 'я'.repeat(3000), hashtags: [] })]).toHaveLength(2200);
  });
});

describe('TikTok: фото-пост', () => {
  const input = { title: 'т'.repeat(120), description: 'подпись', hashtags: [], imageUrls: ['https://x/1.jpg'], isAiGenerated: true };
  const t = { privacyLevel: 'SELF_ONLY', allowComment: false, allowDuet: false, allowStitch: false, brandOrganic: false, brandedContent: false };
  it('сразу в профиль: музыка TikTok, метка ИИ, заголовок до 90 символов', () => {
    const b = photoPostBody(input, t);
    expect(b).toMatchObject({ post_mode: 'DIRECT_POST', is_aigc: true, post_info: { auto_add_music: true, privacy_level: 'SELF_ONLY' } });
    expect(b.post_info.title).toHaveLength(90);
  });
  it('во входящие: без полей прямой публикации', () => {
    const b = photoPostBody(input, { ...t, mode: 'inbox' });
    expect(b.post_mode).toBe('MEDIA_UPLOAD');
    expect(Object.keys(b.post_info)).toEqual(['title', 'description']);
  });
});
