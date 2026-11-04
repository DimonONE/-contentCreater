/** Подписи и цвета статусов публикаций — общие для календаря, списка и клипов. */
export const PUB_STATUS: Record<string, { label: string; cls: string }> = {
  DRAFT: { label: 'черновик', cls: 'bg-slate-100 text-slate-600' },
  SCHEDULED: { label: 'запланировано', cls: 'bg-blue-50 text-blue-700' },
  QUEUED: { label: 'в очереди', cls: 'bg-blue-50 text-blue-700' },
  UPLOADING: { label: 'загружается', cls: 'bg-amber-50 text-amber-700' },
  PROCESSING: { label: 'обрабатывается платформой', cls: 'bg-amber-50 text-amber-700' },
  PUBLISHED: { label: 'опубликовано', cls: 'bg-emerald-50 text-emerald-700' },
  FAILED: { label: 'ошибка', cls: 'bg-red-50 text-red-700' },
  CANCELLED: { label: 'отменено', cls: 'bg-slate-100 text-slate-400 line-through' },
};

export const PLATFORM_ICON: Record<string, string> = { TIKTOK: '🎵', YOUTUBE: '▶️' };
export const PLATFORM_LABEL: Record<string, string> = { TIKTOK: 'TikTok', YOUTUBE: 'YouTube' };

export function StatusBadge({ status }: { status: string }) {
  const s = PUB_STATUS[status] ?? { label: status, cls: 'bg-slate-100' };
  return <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${s.cls}`}>{s.label}</span>;
}

/** Date → значение для <input type="datetime-local"> в локальном времени. */
export function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
