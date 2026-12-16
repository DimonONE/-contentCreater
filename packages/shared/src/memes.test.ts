import { describe, expect, it } from 'vitest';
import { isSameJoke, parseMemeIdeas } from './memes.js';

const ok = { layout: 'caption', panels: [{ prompt: 'tired cat', text: 'Понедельник' }], caption: 'x', hashtags: ['мем', '#мем', 'to day!'] };

describe('parseMemeIdeas', () => {
  it('достаёт JSON из обёртки и чистит хэштеги', () => {
    const [m] = parseMemeIdeas('Вот:\n```json\n' + JSON.stringify({ memes: [ok] }) + '\n```');
    expect(m?.hashtags).toEqual(['#мем', '#today']);
  });
  it('отбрасывает битые идеи, оставляя хорошие', () => {
    expect(parseMemeIdeas(JSON.stringify([ok, { ...ok, layout: 'duo' }, { layout: 'x' }]))).toHaveLength(1);
  });
  it('не падает на мусоре', () => {
    expect(parseMemeIdeas('нет')).toEqual([]);
    expect(parseMemeIdeas('{"a": ')).toEqual([]);
  });
});

describe('isSameJoke', () => {
  it('ловит пересказ', () => {
    expect(isSameJoke('Начальник печатает сообщение уже пять минут', 'Начальник печатает… уже четыре минуты')).toBe(true);
    expect(isSameJoke('Я в три часа ночи после еще одной серии', 'Я в 3 часа ночи, после «ещё одна серия и спать»')).toBe(true);
    expect(isSameJoke('Зашёл в магазин за хлебом, а на кассе 4700', 'Когда зашёл в магазин за хлебом, а на кассе 4 700')).toBe(true);
  });
  it('пропускает разные шутки', () => {
    expect(isSameJoke('Когда друг прислал голосовое на пять минут', 'Созвон на пять минут / Второй час созвона')).toBe(false);
    expect(isSameJoke('Я после тренировки', 'Когда зашёл в магазин за хлебом')).toBe(false);
  });
});
