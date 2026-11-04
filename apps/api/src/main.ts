/**
 * API (ТЗ 3, 9): NestJS на Fastify. REST под /api/v1, JWT в httpOnly-cookie,
 * WebSocket (Socket.IO) namespace /events, /health и /ready.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import fastifyCookie from '@fastify/cookie';
import { assertTopology } from '@content-move/queue';
import { AppModule } from './app.module.js';
import { MUSIC_MAX_BYTES } from './modules/music.controller.js';

// Prisma отдаёт BigInt (views и т.п.) — сериализуем в number для JSON-ответов.
(BigInt.prototype as unknown as { toJSON: () => number }).toJSON = function () {
  return Number(this as unknown as bigint);
};

async function bootstrap(): Promise<void> {
  const adapter = new FastifyAdapter({ trustProxy: true });
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, {
    bufferLogs: false,
  });

  await app.register(fastifyCookie as never);

  // Загрузка файлов (доказательства прав, музыка) сырым телом — без multipart-зависимостей.
  // Общий потолок — самый большой из лимитов; конкретные лимиты проверяют обработчики.
  app
    .getHttpAdapter()
    .getInstance()
    .addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MUSIC_MAX_BYTES }, (_req, body, done) =>
      done(null, body),
    );
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'ready'] });
  app.enableCors({ origin: process.env.WEB_ORIGIN ?? true, credentials: true });

  const instance = app.getHttpAdapter().getInstance();
  instance.get('/health', async () => ({ status: 'ok' }));
  instance.get('/ready', async () => ({ status: 'ready' }));

  await assertTopology().catch((e) => console.error('topology assert failed', e));

  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port, '0.0.0.0');
  console.log(`API слушает http://localhost:${port} (REST /api/v1, WS /events)`);
}

bootstrap().catch((e) => {
  console.error('API bootstrap failed', e);
  process.exit(1);
});
