/**
 * Фабрика провайдеров. При MOCK_PROVIDERS=true всё — заглушки (ТЗ 11).
 * Иначе выбирается реальная реализация по переменным окружения.
 *
 * REAL_PLATFORMS=tiktok — платформа работает по-настоящему (поиск, загрузка,
 * OAuth, публикация), даже если MOCK_PROVIDERS=true: так подключаем платформы
 * по одной, не трогая остальные.
 */
import { Platform } from '@content-move/shared';
import {
  MockDiscoveryProvider,
  MockDownloader,
  MockDubProvider,
  MockLlmProvider,
  MockPublisher,
  MockSttProvider,
} from './mocks.js';
import {
  ApifyTiktokDiscoveryProvider,
  TiktokManualDiscoveryProvider,
} from './real/discovery-tiktok.js';
import { isDirectMediaUrl, YoutubeDiscoveryProvider } from './real/discovery-youtube.js';
import { YtDlpDownloader } from './real/download-ytdlp.js';
import { ElevenLabsDubProvider, ElevenLabsSttProvider } from './real/elevenlabs.js';
import { RealLlmProvider } from './real/llm.js';
import { HeuristicLlmProvider } from './real/llm-heuristic.js';
import { WhisperSttProvider } from './real/stt-whisper.js';
import { PiperDubProvider } from './real/tts-piper.js';
import { AggregatorPublisher, TiktokPublisher } from './real/publish-tiktok.js';
import { TiktokBrowserPublisher } from './real/publish-tiktok-browser.js';
import { YoutubePublisher } from './real/publish-youtube.js';
import type {
  DiscoveryProvider,
  Downloader,
  DubProvider,
  LlmProvider,
  Publisher,
  SttProvider,
} from './types.js';

const isMock = (): boolean => process.env.MOCK_PROVIDERS === 'true';

/**
 * REAL_PROCESSING=true — транскрипция (Whisper), перевод/моменты (LibreTranslate/эвристика)
 * и озвучка (Piper) работают по-настоящему, даже если площадки на заглушках.
 */
const mockProcessing = (): boolean => isMock() && process.env.REAL_PROCESSING !== 'true';

const realPlatforms = (): string[] =>
  (process.env.REAL_PLATFORMS ?? '')
    .split(',')
    .map((p) => p.trim().toUpperCase())
    .filter(Boolean);

/** Платформа на заглушках? false, если она в REAL_PLATFORMS или моков нет вовсе. */
export function isMockPlatform(platform: string): boolean {
  return isMock() && !realPlatforms().includes(platform.toUpperCase());
}

export function getDiscoveryProvider(platform: string): DiscoveryProvider {
  if (isMockPlatform(platform)) return new MockDiscoveryProvider();
  // Бесплатный путь по умолчанию: TikTok-поиск через платный провайдер не
  // используется — только ручное добавление по ссылке (resolveUrl).
  if (platform === Platform.TIKTOK) {
    return process.env.TIKTOK_DISCOVERY_PROVIDER === 'apify'
      ? new ApifyTiktokDiscoveryProvider()
      : new TiktokManualDiscoveryProvider();
  }
  return new YoutubeDiscoveryProvider();
}

/** Адреса, которые генерирует заглушка поиска — для них синтетическое видео. */
export function isMockUrl(url: string): boolean {
  return /^https?:\/\/example\.com\//i.test(url);
}

/**
 * Загрузчик: скачивание по ссылке API площадок не требует — любая настоящая ссылка
 * (YouTube, TikTok, прямой файл) идёт через yt-dlp, даже если поиск/публикация
 * площадки на заглушках. Синтетика — только для адресов заглушки.
 */
export function getDownloader(platform: string, url = ''): Downloader {
  if (isDirectMediaUrl(url)) return new YtDlpDownloader();
  return isMockPlatform(platform) && (isMockUrl(url) || !url)
    ? new MockDownloader()
    : new YtDlpDownloader();
}

export function getSttProvider(): SttProvider {
  if (mockProcessing()) return new MockSttProvider();
  // Бесплатно по умолчанию — локальный Whisper. ElevenLabs Scribe — опционально.
  return process.env.STT_PROVIDER === 'elevenlabs'
    ? new ElevenLabsSttProvider()
    : new WhisperSttProvider();
}

export function getLlmProvider(): LlmProvider {
  if (mockProcessing()) return new MockLlmProvider();
  // Бесплатно по умолчанию — эвристика без внешних API.
  const p = process.env.LLM_PROVIDER ?? 'heuristic';
  return p === 'anthropic' || p === 'openai' ? new RealLlmProvider() : new HeuristicLlmProvider();
}

export function getDubProvider(): DubProvider {
  if (mockProcessing()) return new MockDubProvider();
  // Бесплатно по умолчанию — локальный Piper (voiceover). ElevenLabs — опционально.
  return process.env.DUB_PROVIDER === 'elevenlabs'
    ? new ElevenLabsDubProvider()
    : new PiperDubProvider();
}

/** via='browser' — принудительно через Chrome (кнопка проверки), независимо от TIKTOK_PUBLISHER. */
export function getPublisher(platform: string, via?: unknown): Publisher {
  if (isMockPlatform(platform)) return new MockPublisher(platform);

  if (process.env.USE_AGGREGATOR === 'true') {
    return new AggregatorPublisher(platform);
  }

  if (platform === Platform.TIKTOK) {
    return via === 'browser' || process.env.TIKTOK_PUBLISHER === 'browser'
      ? new TiktokBrowserPublisher()
      : new TiktokPublisher();
  }

  return new YoutubePublisher();
}
