import { Body, Controller, Get, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@content-move/db';
import { loginDto } from '@content-move/shared';
import { AUTH_COOKIE, isOperatorEmail, signToken, verifyPassword, verifyToken } from '../common/auth.js';
import { Public } from '../common/auth.guard.js';
import { parseOrThrow } from '../common/zod.pipe.js';

@Controller('auth')
export class AuthController {
  @Public()
  @Post('login')
  async login(@Body() body: unknown, @Req() req: FastifyRequest, @Res({ passthrough: true }) res: FastifyReply) {
    const { email, password } = parseOrThrow(loginDto, body);
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !isOperatorEmail(user.email) || !verifyPassword(password, user.passwordHash)) {
      throw new UnauthorizedException('Неверный email или пароль');
    }
    const token = signToken({ sub: user.id, email: user.email });
    res.setCookie(AUTH_COOKIE, token, {
      httpOnly: true,
      // Secure — когда клиент пришёл по HTTPS (ngrok/прокси, trustProxy читает
      // X-Forwarded-Proto); вход по голому IP через HTTP продолжает работать.
      secure: process.env.COOKIE_SECURE === 'true' || req.protocol === 'https',
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 3600,
    });
    return { id: user.id, email: user.email };
  }

  @Public()
  @Post('logout')
  logout(@Res({ passthrough: true }) res: FastifyReply) {
    res.clearCookie(AUTH_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Get('me')
  me(@Req() req: FastifyRequest & { cookies: Record<string, string> }) {
    const token = req.cookies?.[AUTH_COOKIE];
    const user = token ? verifyToken(token) : null;
    if (!user) throw new UnauthorizedException();
    return { id: user.sub, email: user.email };
  }
}
