import { BadRequestException } from '@nestjs/common';
import { uploadBuffer } from '@content-move/media';

/** Лимит файла-доказательства прав (скриншот переписки, PDF договора). */
export const PROOF_MAX_BYTES = 20 * 1024 * 1024;

const ALLOWED_EXT = /\.(pdf|png|jpe?g|webp|gif|txt|eml|docx?)$/i;

/**
 * Сохраняет сырое тело запроса (application/octet-stream) в хранилище.
 * Имя файла приходит в query; оставляем только безопасные символы.
 */
export async function saveProof(prefix: string, filename: string | undefined, body: unknown): Promise<string> {
  if (!Buffer.isBuffer(body) || body.length === 0) throw new BadRequestException('Пустой файл');
  if (body.length > PROOF_MAX_BYTES) throw new BadRequestException('Файл больше 20 МБ');
  // Буквы любых алфавитов сохраняем (имена вроде «Договор.pdf»), остальное — в «_».
  const name = (filename ?? 'proof').replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(-80);
  if (!ALLOWED_EXT.test(name)) throw new BadRequestException('Допустимы PDF, изображения, TXT, EML, DOC(X)');
  const key = `${prefix}/${Date.now()}-${name}`;
  await uploadBuffer(key, body);
  return key;
}
