/**
 * RabbitMQ Management API (ТЗ 9: GET /queues — глубина и consumers).
 */
import { ALL_QUEUES, DEAD_QUEUE } from '@content-move/shared';

export interface QueueStat {
  name: string;
  messages: number;
  consumers: number;
}

export async function fetchQueueStats(): Promise<QueueStat[]> {
  const base = process.env.RABBITMQ_MGMT_URL;
  if (!base) {
    // Без management URL возвращаем нули — панель всё равно отрисуется.
    return [...ALL_QUEUES, DEAD_QUEUE].map((name) => ({ name, messages: 0, consumers: 0 }));
  }
  try {
    const url = new URL(base);
    const auth = Buffer.from(`${url.username}:${url.password}`).toString('base64');
    const api = `${url.protocol}//${url.host}/api/queues`;
    const res = await fetch(api, { headers: { Authorization: `Basic ${auth}` } });
    if (!res.ok) throw new Error(`mgmt ${res.status}`);
    const data = (await res.json()) as Array<{
      name: string;
      messages?: number;
      consumers?: number;
    }>;
    const wanted = new Set<string>([...ALL_QUEUES, DEAD_QUEUE]);
    return data
      .filter((q) => wanted.has(q.name))
      .map((q) => ({ name: q.name, messages: q.messages ?? 0, consumers: q.consumers ?? 0 }));
  } catch {
    return [...ALL_QUEUES, DEAD_QUEUE].map((name) => ({ name, messages: 0, consumers: 0 }));
  }
}
