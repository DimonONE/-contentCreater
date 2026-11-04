import { scryptSync, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';

const SECRET = process.env.JWT_SECRET ?? 'dev-secret';
export const AUTH_COOKIE = 'cm_token';

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const computed = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}

export function signToken(payload: { sub: string; email: string }): string {
  return jwt.sign(payload, SECRET, { expiresIn: '7d' });
}

/**
 * MVP — один оператор (ТЗ 1): входить может только учётка из OPERATOR_EMAIL.
 * Прежние учётки в БД (напр. дефолтная после смены OPERATOR_EMAIL) не пускаем.
 */
export function isOperatorEmail(email: string): boolean {
  const operator = process.env.OPERATOR_EMAIL;
  return !operator || email.toLowerCase() === operator.toLowerCase();
}

export function verifyToken(token: string): { sub: string; email: string } | null {
  try {
    const payload = jwt.verify(token, SECRET) as { sub: string; email: string };
    return isOperatorEmail(payload.email) ? payload : null;
  } catch {
    return null;
  }
}
