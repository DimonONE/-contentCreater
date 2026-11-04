import { useQuery } from '@tanstack/react-query';
import { api } from './api.js';

/** URL файла из хранилища (presigned S3 или локальный mock-путь API). */
export function useMediaUrl(key?: string | null) {
  const { data } = useQuery({
    queryKey: ['media', key],
    queryFn: () => api.get<{ url: string }>(`/media?key=${encodeURIComponent(key!)}`),
    enabled: Boolean(key),
    staleTime: 10 * 60 * 1000, // presigned живёт 15 мин
  });
  return data?.url;
}

/** Секунды → «1:05.5». */
export function fmtTime(s: number): string {
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest.toFixed(1).padStart(4, '0')}`;
}
