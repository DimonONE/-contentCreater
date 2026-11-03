import { io, type Socket } from 'socket.io-client';
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';

let socket: Socket | null = null;

function getSocket(): Socket {
  if (!socket) {
    socket = io('/events', { withCredentials: true, transports: ['websocket', 'polling'] });
  }
  return socket;
}

/**
 * События с сервера инвалидируют кэш TanStack Query — отдельного стора не нужно
 * (ТЗ 9). Realtime-обновление панели без перезагрузки.
 */
export function useRealtime(): void {
  const qc = useQueryClient();
  useEffect(() => {
    const s = getSocket();
    const onEvent = (): void => {
      qc.invalidateQueries();
    };
    s.on('event', onEvent);
    return () => {
      s.off('event', onEvent);
    };
  }, [qc]);
}

export function onEventType(type: string, cb: (payload: unknown) => void): () => void {
  const s = getSocket();
  s.on(type, cb);
  return () => s.off(type, cb);
}
