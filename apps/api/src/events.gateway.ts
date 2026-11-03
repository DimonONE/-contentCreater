/**
 * WebSocket-шлюз (ТЗ 9): namespace /events. Воркеры публикуют события в
 * Redis-канал `events`, API ретранслирует их подписанным клиентам (Socket.IO).
 * Realtime ≤ 2 с (ТЗ 11).
 */
import { OnGatewayInit, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Server } from 'socket.io';
import { subscribeEvents } from '@content-move/queue';
import type { AppEvent } from '@content-move/shared';

@WebSocketGateway({ namespace: '/events', cors: { origin: true, credentials: true } })
export class EventsGateway implements OnGatewayInit {
  @WebSocketServer()
  server!: Server;

  afterInit(): void {
    subscribeEvents((event: AppEvent) => {
      // Транслируем событие всем подключённым клиентам под именем его типа.
      this.server.emit(event.type, event);
      this.server.emit('event', event);
    });
  }
}
