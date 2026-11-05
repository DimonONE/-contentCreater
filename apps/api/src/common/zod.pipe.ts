import { BadRequestException, PipeTransform } from '@nestjs/common';
import type { z, ZodTypeAny } from 'zod';

/**
 * Понятное сообщение: собственные тексты правил (refine) — как есть, поля — «поле: причина».
 * Раньше было общее «Ошибка валидации», и экран не мог объяснить, что не так.
 */
function describe(issues: z.ZodIssue[]): string {
  const custom = issues.find((i) => i.code === 'custom');
  if (custom) return custom.message;
  const first = issues[0];
  if (!first) return 'Ошибка валидации';
  if (/[а-яё]/i.test(first.message)) return first.message; // своё сообщение из схемы
  const field = first.path.join('.');
  return field ? `Неверное поле «${field}»: ${first.message}` : first.message;
}

/** Валидация тела/квери по zod-схеме (общие схемы из packages/shared). */
export class ZodValidationPipe<S extends ZodTypeAny> implements PipeTransform {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.infer<S> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({ message: describe(result.error.issues), issues: result.error.issues });
    }
    return result.data;
  }
}

/** Хелпер для разового парсинга внутри контроллера. */
export function parseOrThrow<S extends ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new BadRequestException({ message: describe(result.error.issues), issues: result.error.issues });
  }
  return result.data;
}
