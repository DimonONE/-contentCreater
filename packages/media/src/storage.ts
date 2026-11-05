/**
 * S3-совместимое хранилище (MinIO в dev, R2/S3 в prod).
 * Ключи: sources/{id}/original.mp4, clips/{id}/raw.mp4, clips/{id}/{lang}/final.mp4 и т.п.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { pipeline } from 'node:stream/promises';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type GetObjectCommandOutput,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Readable } from 'node:stream';

// Локальный FS-бэкенд хранилища при MOCK_PROVIDERS=true — самодостаточный прогон
// пайплайна в CI без MinIO/S3.
const MOCK = (): boolean => process.env.MOCK_PROVIDERS === 'true';
// Публичный путь API, через который отдаются файлы mock-хранилища (см. MediaController).
const MOCK_MEDIA_URL = '/api/v1/media/file';
// Каталог mock-хранилища. В docker-стеке указывается на общий том (MOCK_S3_DIR),
// чтобы воркеры-контейнеры обменивались артефактами между стадиями без MinIO/S3.
const mockRoot = (): string => process.env.MOCK_S3_DIR ?? join(tmpdir(), 'cm-s3');
const mockPath = (key: string): string => join(mockRoot(), key);

let client: S3Client | undefined;

export function getS3(): S3Client {
  if (!client) {
    client = new S3Client({
      endpoint: process.env.S3_ENDPOINT,
      region: process.env.S3_REGION ?? 'us-east-1',
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY ?? 'minioadmin',
        secretAccessKey: process.env.S3_SECRET_KEY ?? 'minioadmin',
      },
    });
  }
  return client;
}

const bucket = (): string => process.env.S3_BUCKET ?? 'content-move';

export async function uploadFile(key: string, localPath: string, contentType?: string): Promise<string> {
  if (MOCK()) {
    const dest = mockPath(key);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(localPath, dest);
    return key;
  }
  await getS3().send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: key,
      Body: createReadStream(localPath),
      ContentType: contentType,
    }),
  );
  return key;
}

export async function uploadBuffer(key: string, body: Buffer, contentType?: string): Promise<string> {
  if (MOCK()) {
    const dest = mockPath(key);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, body);
    return key;
  }
  await getS3().send(
    new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType }),
  );
  return key;
}

export async function downloadFile(key: string, localPath: string): Promise<string> {
  if (MOCK()) {
    await mkdir(dirname(localPath), { recursive: true });
    try {
      await copyFile(mockPath(key), localPath);
    } catch {
      // Ключ ещё не создан (напр. raw.wav как «оригинальная дорожка») — пишем плейсхолдер.
      await writeFile(localPath, 'MOCK');
    }
    return localPath;
  }
  const out: GetObjectCommandOutput = await getS3().send(
    new GetObjectCommand({ Bucket: bucket(), Key: key }),
  );
  await mkdir(dirname(localPath), { recursive: true });
  await pipeline(out.Body as Readable, createWriteStream(localPath));
  return localPath;
}

/**
 * Удалить все файлы под префиксом (напр. clips/{id}/ или sources/{id}/) — при удалении
 * клипа/источника, чтобы медиа не копились на диске.
 */
export async function deletePrefix(prefix: string): Promise<void> {
  if (!prefix.endsWith('/') || prefix.length < 3) throw new Error(`небезопасный префикс: ${prefix}`);
  if (MOCK()) {
    const root = resolve(mockRoot());
    const target = mockFilePath(prefix.slice(0, -1));
    if (target && target.startsWith(root)) await rm(target, { recursive: true, force: true });
    return;
  }
  let token: string | undefined;
  do {
    const page = await getS3().send(new ListObjectsV2Command({ Bucket: bucket(), Prefix: prefix, ContinuationToken: token }));
    const objects = (page.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (objects.length) await getS3().send(new DeleteObjectsCommand({ Bucket: bucket(), Delete: { Objects: objects } }));
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
}

/** Короткоживущий presigned URL (ТЗ 11: ≤ 15 мин). */
export async function presignGet(key: string, expiresSec = 900): Promise<string> {
  if (MOCK()) return `${MOCK_MEDIA_URL}?key=${encodeURIComponent(key)}`;
  return getSignedUrl(getS3(), new GetObjectCommand({ Bucket: bucket(), Key: key }), {
    expiresIn: expiresSec,
  });
}

/**
 * Абсолютный путь файла в mock-хранилище или null, если ключ выходит за его пределы
 * или mock-режим выключен. Используется API для отдачи файлов в панель.
 */
export function mockFilePath(key: string): string | null {
  if (!MOCK()) return null;
  const root = resolve(mockRoot());
  const full = resolve(root, key);
  return full.startsWith(root + sep) ? full : null;
}

export const keys = {
  original: (sourceId: string) => `sources/${sourceId}/original.mp4`,
  audio: (sourceId: string) => `sources/${sourceId}/audio.wav`,
  rawClip: (clipId: string) => `clips/${clipId}/raw.mp4`,
  rawAudio: (clipId: string) => `clips/${clipId}/raw.wav`,
  dubAudio: (clipId: string, lang: string) => `clips/${clipId}/${lang}/dub.wav`,
  subtitles: (clipId: string, lang: string) => `clips/${clipId}/${lang}/subs.ass`,
  finalClip: (clipId: string, lang: string) => `clips/${clipId}/${lang}/final.mp4`,
  thumbnail: (clipId: string, lang: string) => `clips/${clipId}/${lang}/thumb.jpg`,
  rightsProof: (sourceId: string, name: string) => `rights/${sourceId}/${name}`,
};
