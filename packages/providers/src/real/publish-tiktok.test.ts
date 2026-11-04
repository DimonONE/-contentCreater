import { describe, expect, it } from 'vitest';
import { caption, pickPrivacy, planChunks } from './publish-tiktok.js';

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
