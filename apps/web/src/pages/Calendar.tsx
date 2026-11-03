import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import interactionPlugin from '@fullcalendar/interaction';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';

const COLORS: Record<string, string> = { YOUTUBE: '#dc2626', TIKTOK: '#0f172a' };

export default function Calendar() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['pubs', 'calendar'], queryFn: () => api.get<any[]>('/publications') });

  const move = useMutation({
    mutationFn: ({ id, scheduledAt }: { id: string; scheduledAt: string }) => api.patch(`/publications/${id}`, { scheduledAt }),
    onSuccess: () => qc.invalidateQueries(),
  });
  const publishNow = useMutation({ mutationFn: (id: string) => api.post(`/publications/${id}/publish-now`), onSuccess: () => qc.invalidateQueries() });
  const cancel = useMutation({ mutationFn: (id: string) => api.patch(`/publications/${id}`, { status: 'CANCELLED' }), onSuccess: () => qc.invalidateQueries() });

  const events = (data ?? [])
    .filter((p) => p.scheduledAt)
    .map((p) => ({
      id: p.id,
      title: `${p.account?.platform ?? ''} · ${p.title || 'пост'} [${p.status}]`,
      start: p.scheduledAt,
      backgroundColor: COLORS[p.account?.platform] ?? '#64748b',
      editable: ['DRAFT', 'SCHEDULED'].includes(p.status),
    }));

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Календарь публикаций</h1>
      <div className="rounded-lg border bg-white p-4">
        <FullCalendar
          plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
          initialView="timeGridWeek"
          headerToolbar={{ left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek' }}
          editable
          events={events}
          height="auto"
          eventDrop={(info) => info.event.start && move.mutate({ id: info.event.id, scheduledAt: info.event.start.toISOString() })}
          eventClick={(info) => {
            const action = window.prompt('Действие: publish / cancel', 'publish');
            if (action === 'publish') publishNow.mutate(info.event.id);
            if (action === 'cancel') cancel.mutate(info.event.id);
          }}
        />
      </div>
      <p className="mt-2 text-xs text-slate-400">Перетащите событие для переноса. Клик — «опубликовать сейчас» или отмена (до статуса QUEUED).</p>
    </div>
  );
}
