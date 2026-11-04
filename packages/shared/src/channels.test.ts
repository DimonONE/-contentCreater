import { describe, expect, it } from 'vitest';
import { findAllowedChannel, parseChannelInput } from './channels.js';

describe('parseChannelInput', () => {
  it('YouTube: ссылка /channel/, голый UC-id, @handle и ссылка на handle', () => {
    const id = 'UC' + 'a'.repeat(22);
    expect(parseChannelInput('YOUTUBE', `https://www.youtube.com/channel/${id}`)).toEqual({ kind: 'id', value: id });
    expect(parseChannelInput('YOUTUBE', id)).toEqual({ kind: 'id', value: id });
    expect(parseChannelInput('YOUTUBE', '@MrBeast')).toEqual({ kind: 'handle', value: 'MrBeast' });
    expect(parseChannelInput('YOUTUBE', 'https://youtube.com/@MrBeast/videos')).toEqual({ kind: 'handle', value: 'MrBeast' });
  });

  it('TikTok: ссылка на профиль и @username → username в нижнем регистре', () => {
    expect(parseChannelInput('TIKTOK', 'https://www.tiktok.com/@Some.User?lang=ru')).toEqual({ kind: 'id', value: 'some.user' });
    expect(parseChannelInput('TIKTOK', '@Some_User')).toEqual({ kind: 'id', value: 'some_user' });
  });

  it('мусор — null', () => {
    expect(parseChannelInput('YOUTUBE', 'https://example.com/a b')).toBeNull();
    expect(parseChannelInput('TIKTOK', '   ')).toBeNull();
  });
});

describe('findAllowedChannel', () => {
  const allowed = [
    { platform: 'YOUTUBE', channelId: 'UCxyz' },
    { platform: 'TIKTOK', channelId: 'creator' },
  ];
  it('YouTube — по channelId, TikTok — по id или имени без учёта регистра', () => {
    expect(findAllowedChannel(allowed, { platform: 'YOUTUBE', channelId: 'UCxyz', channelName: 'X' })).toBe(allowed[0]);
    expect(findAllowedChannel(allowed, { platform: 'TIKTOK', channelId: '123', channelName: '@Creator' })).toBe(allowed[1]);
    expect(findAllowedChannel(allowed, { platform: 'YOUTUBE', channelId: 'creator', channelName: 'creator' })).toBeUndefined();
  });
});
