/**
 * Интерфейсы адаптеров (ТЗ 2, 6). Провайдеры поиска, STT, LLM, озвучки и
 * публикации изолированы за интерфейсами, чтобы менять их без переписывания
 * пайплайна. Все реализации — в этом пакете (+ mock).
 */
import type {
  CandidateVideo,
  ChannelInput,
  ClipMoment,
  Language,
  Privacy,
  PublishResult,
  PublishStatus,
  SceneMarker,
  TranscriptResult,
} from '@content-move/shared';

export interface DiscoveryRuleInput {
  platform: string;
  keywords: string[];
  region: string;
  language: string;
  minViews: number;
  maxAgeDays: number;
  minDurationS: number;
  maxDurationS: number;
  licenseFilter: string;
  /** Только эти каналы (белый список). Для TikTok — usernames. */
  channelIds?: string[];
}

export interface ResolvedChannel {
  channelId: string;
  channelName: string;
}

/** Поиск кандидатов. YouTube считает расход квоты через переданный хук. */
export interface DiscoveryProvider {
  readonly name: string;
  search(rule: DiscoveryRuleInput, ctx: DiscoveryContext): Promise<CandidateVideo[]>;
  /** Разбор одиночной ссылки (ручное добавление). */
  resolveUrl(url: string): Promise<CandidateVideo | null>;
  /** @handle → channelId (YouTube). Если не реализовано — ввод используется как есть. */
  resolveChannel?(input: ChannelInput): Promise<ResolvedChannel | null>;
}

export interface DiscoveryContext {
  /** Списать N единиц квоты YouTube; бросает QUOTA_EXCEEDED при превышении бюджета. */
  spendQuota(units: number): Promise<void>;
  remainingQuota(): Promise<number>;
}

export interface Downloader {
  readonly name: string;
  /** Скачать источник в localPath. Возвращает путь. */
  download(url: string, localPath: string, maxDurationS: number): Promise<string>;
}

export interface SttProvider {
  readonly name: string;
  transcribe(audioPath: string): Promise<TranscriptResult>;
}

export interface MomentRequest {
  segments: TranscriptResult['segments'];
  scenes: SceneMarker[];
  clipMinS: number;
  clipMaxS: number;
  clipsPerVideo: number;
  durationS: number;
}

export interface GeneratedMeta {
  title: string;
  description: string;
  hashtags: string[];
}

export interface LlmProvider {
  readonly name: string;
  findMoments(req: MomentRequest): Promise<ClipMoment[]>;
  translate(text: string, targetLang: Language): Promise<string>;
  generateMeta(params: {
    title: string;
    transcriptExcerpt: string;
    targetLang: Language;
    sourceAuthor: string;
  }): Promise<GeneratedMeta>;
}

export interface DubJob {
  providerJobId: string;
}
export interface DubPollResult {
  state: 'processing' | 'done' | 'failed';
  audioPath?: string;
  srt?: string;
  costUnits?: number;
  error?: string;
}

export interface DubProvider {
  readonly name: string;
  /** Запуск дубляжа (ElevenLabs Dubbing API v2). */
  startDubbing(params: {
    inputVideoPath: string;
    targetLang: Language;
    numSpeakers?: number;
  }): Promise<DubJob>;
  /** Опрос статуса; не держит воркер (задача перепубликуется с задержкой). */
  pollDubbing(jobId: string, outAudioPath: string): Promise<DubPollResult>;
  /** Режим voiceover: TTS переведённого текста. */
  synthesizeVoiceover(params: {
    text: string;
    voiceId: string | null;
    targetLang: Language;
    outAudioPath: string;
  }): Promise<{ costUnits: number }>;
}

export interface PublishInput {
  /** ID задачи очереди: одинаков при повторах, ключ идемпотентности для внешних сервисов. */
  jobId?: string;
  platform: string;
  accountExternalId: string;
  accessToken: string;
  videoPath: string;
  /** Фото-пост (мем): публичные https-ссылки на JPEG; videoPath тогда не используется */
  imageUrls?: string[];
  title: string;
  description: string;
  hashtags: string[];
  privacy: Privacy;
  isAiGenerated: boolean;
  publishAt?: Date | null;
  /** TikTok Direct Post: выбор пользователя на экране публикации (обязателен для TikTok) */
  tiktok?: {
    mode?: 'direct' | 'inbox';
    autoMusic?: boolean;
    privacyLevel: string;
    allowComment: boolean;
    allowDuet: boolean;
    allowStitch: boolean;
    brandOrganic: boolean;
    brandedContent: boolean;
  } | null;
}

export interface CreatorInfo {
  privacyLevels: string[];
  maxDurationS: number;
}

export interface Publisher {
  readonly name: string;
  readonly platform: string;
  publish(input: PublishInput): Promise<PublishResult>;
  checkStatus(externalId: string, accessToken: string, accountHandle?: string | null): Promise<PublishStatus>;
  /** TikTok: creator info перед постом (доступная приватность, макс. длительность). */
  getCreatorInfo?(accessToken: string): Promise<CreatorInfo>;
  /** Сбор статистики (опционально, 24/72 ч). */
  fetchStats?(externalId: string, accessToken: string): Promise<Record<string, number>>;
}
