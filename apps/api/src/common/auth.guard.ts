import { CanActivate, ExecutionContext, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { AUTH_COOKIE, verifyToken } from './auth.js';

export const Public = () => SetMetadata('isPublic', true);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>('isPublic', [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<FastifyRequest & { cookies: Record<string, string>; user?: unknown }>();
    const token = req.cookies?.[AUTH_COOKIE];
    const user = token ? verifyToken(token) : null;
    if (!user) throw new UnauthorizedException('Требуется авторизация');
    req.user = user;
    return true;
  }
}
