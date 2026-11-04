import { describe, expect, it, vi } from 'vitest';
import { settingsSchema } from '@content-move/shared';

// autoplan импортирует prisma/queue при загрузке модуля — для чистой функции они не нужны.
vi.mock('@content-move/db', () => ({ prisma: {} }));
vi.mock('@content-move/queue', () => ({ loadSettings: vi.fn(), publishEvent: vi.fn() }));
const { buildMeta } = await import('./autoplan.js');

const URL = 'https://youtube.com/watch?v=abc';

describe('buildMeta: атрибуция Creative Commons', () => {
  it('шаблон по умолчанию уже содержит источник — не дублируем', () => {
    const s = settingsSchema.parse({});
    const meta = buildMeta(s, 'Клип', '', 'Автор', URL, 'CREATIVE_COMMONS');
    expect(meta.description.match(new RegExp(URL.replace(/[?.]/g, '\\$&'), 'g'))).toHaveLength(1);
  });

  it('шаблон без источника — для CC атрибуция дописывается, для остальных нет', () => {
    const s = settingsSchema.parse({ publishing: { descriptionTemplate: '{title} {hashtags}' } });
    expect(buildMeta(s, 'Клип', '', 'Автор', URL, 'CREATIVE_COMMONS').description).toContain(`Автор: Автор — ${URL} (CC BY)`);
    expect(buildMeta(s, 'Клип', '', 'Автор', URL, 'AUTHOR_PERMISSION').description).not.toContain(URL);
  });

  it('музыка под CC BY — строка атрибуции в конце описания', () => {
    const s = settingsSchema.parse({});
    const credit = 'Музыка: «Heroic Age» — Kevin MacLeod (CC BY 4.0)';
    expect(buildMeta(s, 'Клип', '', 'Автор', URL, 'OWN', credit).description.endsWith(credit)).toBe(true);
    expect(buildMeta(s, 'Клип', '', 'Автор', URL, 'OWN', null).description).not.toContain('Музыка');
  });
});
