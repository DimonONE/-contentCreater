/** Клиент Python-сервиса tiktok-automation (infra/tiktok-automation): публикация через Chrome. */
import { ErrorCode, WorkerError } from '@content-move/shared';

export type AutomationAccountStatus =
  'authorized' | 'not_authorized' | 'authorizing' | 'publishing' | 'error';

export interface AutomationJob {
  jobId: string;
  /** unknown — результат установить нельзя (например, Chrome упал после нажатия Post) */
  status: 'queued' | 'processing' | 'completed' | 'failed' | 'unknown';
  externalId: string | null;
  url: string | null;
  publishedAt: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

const token = (): string => process.env.TIKTOK_AUTOMATION_TOKEN ?? '';
const baseUrl = (): string =>
  (process.env.TIKTOK_AUTOMATION_URL || 'http://tiktok-automation:8000').replace(/\/$/, '');

export const automationConfigured = (): boolean => Boolean(token());

async function request<T>(path: string, init: RequestInit = {}, timeoutMs = 10_000): Promise<T> {
  if (!automationConfigured()) {
    throw WorkerError.fatal(
      ErrorCode.UPLOAD_FAILED,
      'Публикация через Chrome не настроена: задайте TIKTOK_AUTOMATION_TOKEN',
    );
  }
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token()}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    // Повтор безопасен: сервис узнаёт задание по jobId.
    throw WorkerError.retryable(
      ErrorCode.UPLOAD_FAILED,
      'Сервис tiktok-automation недоступен — проверьте, что контейнер запущен',
    );
  }
  const body = (await res.json().catch(() => ({}))) as {
    detail?: { errorCode?: string; errorMessage?: string };
  };
  if (res.ok) return body as T;
  const message = body.detail?.errorMessage ?? `tiktok-automation: HTTP ${res.status}`;
  // Код в detail — осознанный отказ сервиса (нет загрузчика, неверное задание): повтор не поможет.
  if (body.detail?.errorCode || res.status < 500)
    throw WorkerError.fatal(ErrorCode.UPLOAD_FAILED, message);
  throw WorkerError.retryable(ErrorCode.UPLOAD_FAILED, message);
}

export const automationStatus = (accountId: string) =>
  request<{ status: AutomationAccountStatus; error: string | null }>(
    `/accounts/${encodeURIComponent(accountId)}/status`,
  );

export const automationAuthorize = (accountId: string) =>
  request<AutomationJob>(`/accounts/${encodeURIComponent(accountId)}/authorize`, {
    method: 'POST',
  });

export const automationJob = (jobId: string) =>
  request<AutomationJob>(`/jobs/${encodeURIComponent(jobId)}`);

export function automationPublish(
  job: {
    jobId: string;
    accountId: string;
    caption: string;
    settings: object | null;
    mediaType: 'video' | 'photo';
  },
  media: Blob | Blob[],
): Promise<AutomationJob> {
  const form = new FormData();
  form.set('job', JSON.stringify(job));

  if (job.mediaType === 'video') {
    form.set('video', media as Blob, 'video.mp4');
  } else {
    const images = Array.isArray(media) ? media : [media];

    images.forEach((image, index) => {
      form.append('images', image, `image-${index + 1}.jpg`);
    });
  }

  return request('/publish', { method: 'POST', body: form }, 5 * 60_000);
}
