import { BadRequestException, PipeTransform } from '@nestjs/common';
import type { z, ZodTypeAny } from 'zod';

/** Валидация тела/квери по zod-схеме (общие схемы из packages/shared). */
export class ZodValidationPipe<S extends ZodTypeAny> implements PipeTransform {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.infer<S> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({ message: 'Ошибка валидации', issues: result.error.issues });
    }
    return result.data;
  }
}

/** Хелпер для разового парсинга внутри контроллера. */
export function parseOrThrow<S extends ZodTypeAny>(schema: S, value: unknown): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new BadRequestException({ message: 'Ошибка валидации', issues: result.error.issues });
  }
  return result.data;
}
