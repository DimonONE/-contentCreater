import { useState } from 'react';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import interactionPlugin from '@fullcalendar/interaction';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useIsPhone } from '../lib/useMedia.js';
import { PublicationSheet } from '../components/PublicationSheet.js';

const COLORS: Record<string, string> = { YOUTUBE: '#dc2626', TIKTOK: '#0f172a' };
// Перенос/отмена возможны только до QUEUED (ТЗ 5).
const EDITABLE = ['DRAFT', 'SCHEDULED'];

const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'черновик',
  SCHEDULED: 'запланировано',
  QUEUED: 'в очереди',
  UPLOADING: 'загружается',
  PROCESSING: 'обрабатывается',
  PUBLISHED: 'опубликовано',
  FAILED: 'ошибка',
  CANCELLED: 'отменено',
};

/** Date → значение для <input type="datetime-local"> в локальном времени. */
function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const dayKey = (d: Date) => toLocalInput(d).slice(0, 10);

/** Телефон: повестка по дням вместо сетки (ТЗ 10.1). */
function Agenda({ pubs, onOpen }: { pubs: any[]; onOpen: (p: any) => void }) {
  const today = dayKey(new Date());
  const upcoming = pubs
    .filter((p) => p.scheduledAt && (dayKey(new Date(p.scheduledAt)) >= today || !['PUBLISHED', 'CANCELLED'].includes(p.status)))
    .sort((a, b) => +new Date(a.scheduledAt) - +new Date(b.scheduledAt));
  const groups = new Map<string, any[]>();
  for (const p of upcoming) {
    const k = dayKey(new Date(p.scheduledAt));
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }

  if (groups.size === 0) return <div className="text-slate-400">Запланированных публикаций нет</div>;
  return (
    <div className="flex flex-col gap-4">
      {[...groups.entries()].map(([day, items]) => (
        <section key={day}>
          <h2 className="sticky top-[calc(env(safe-area-inset-top)+2.75rem)] z-10 -mx-3 bg-slate-50/95 px-3 py-1 text-sm font-semibold text-slate-600">
            {day === today ? 'Сегодня' : new Date(`${day}T00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
          </h2>
          <div className="flex flex-col gap-2">
            {items.map((p) => (
              <button key={p.id} className="card flex items-center gap-3 text-left" onClick={() => onOpen(p)}>
                <div className="w-12 shrink-0 text-sm font-semibold tabular-nums">
                  {new Date(p.scheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}
                </div>
                <span className="h-8 w-1 shrink-0 rounded" style={{ background: COLORS[p.account?.platform] ?? '#64748b' }} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{p.title || 'Пост'}</div>
                  <div className="truncate text-xs text-slate-500">
                    {p.account?.platform} · {p.account?.language?.toUpperCase()} · {STATUS_LABEL[p.status] ?? p.status}
                  </div>
                </div>
                <span className="text-slate-400" aria-hidden>›</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export default function Calendar() {
  const qc = useQueryClient();
  const isPhone = useIsPhone();
  const [openId, setOpenId] = useState<string | null>(null);
  const { data } = useQuery({ queryKey: ['pubs', 'calendar'], queryFn: () => api.get<any[]>('/publications') });

  const move = useMutation({
    mutationFn: ({ id, scheduledAt }: { id: string; scheduledAt: string }) => api.patch(`/publications/${id}`, { scheduledAt }),
    onSuccess: () => qc.invalidateQueries(),
  });

  const pubs = data ?? [];

  const events = pubs
    .filter((p) => p.scheduledAt)
    .map((p) => ({
      id: p.id,
      title: `${p.account?.platform ?? ''} · ${p.title || 'пост'} [${p.status}]`,
      start: p.scheduledAt,
      // Черновик (снят с расписания) — серым: в срок не уйдёт.
      backgroundColor: p.status === 'DRAFT' ? '#94a3b8' : (COLORS[p.account?.platform] ?? '#64748b'),
      editable: EDITABLE.includes(p.status),
    }));

  return (
    <div>
      <h1 className="page-title">Календарь публикаций</h1>
      {isPhone ? (
        <Agenda pubs={pubs} onOpen={(p) => setOpenId(p.id)} />
      ) : (
        <>
          <div className="card overflow-x-auto">
            <FullCalendar
              plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
              initialView="timeGridWeek"
              headerToolbar={{ left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek,timeGridDay' }}
              editable
              events={events}
              height="auto"
              eventDrop={(info) => info.event.start && move.mutate({ id: info.event.id, scheduledAt: info.event.start.toISOString() })}
              eventClick={(info) => setOpenId(info.event.id)}
            />
          </div>
          <p className="mt-2 text-xs text-slate-400">Перетащите событие для переноса. Клик — действия: опубликовать сейчас, перенести, отменить (до статуса QUEUED).</p>
        </>
      )}
      <PublicationSheet id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}
