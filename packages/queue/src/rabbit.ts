/**
 * RabbitMQ (ТЗ 7.1): exchange pipeline (topic), quorum/durable очереди,
 * очереди ретраев с TTL + dead-letter обратно в pipeline, pipeline.dead.
 *
 * Ретрай сохраняет ИСХОДНЫЙ routing key: сообщение публикуется в per-tier
 * retry-exchange с routingKey = исходный; retry-очередь не задаёт
 * x-dead-letter-routing-key, поэтому при истечении TTL дедлетерится в
 * основной EXCHANGE с тем же routing key и попадает в исходную очередь.
 */
import amqp, { type Channel, type ChannelModel } from 'amqplib';
import {
  ALL_QUEUES,
  DEAD_QUEUE,
  DLX_EXCHANGE,
  EXCHANGE,
  RETRY_TTL_MS,
  RetryQueue,
  type JobMessage,
} from '@content-move/shared';

let connection: ChannelModel | undefined;
let channel: Channel | undefined;

const retryExchange = (rq: RetryQueue): string => `pipeline.retry.${rq.replace('retry.', '')}`;

export async function getChannel(): Promise<Channel> {
  if (channel) return channel;
  connection = await amqp.connect(process.env.RABBITMQ_URL ?? 'amqp://localhost:5672');
  channel = await connection.createChannel();
  return channel;
}

/** Создаёт всю топологию идемпотентно. Вызывается при старте каждого сервиса. */
export async function assertTopology(): Promise<void> {
  const ch = await getChannel();

  await ch.assertExchange(EXCHANGE, 'topic', { durable: true });
  await ch.assertExchange(DLX_EXCHANGE, 'topic', { durable: true });

  const quorum = { durable: true, arguments: { 'x-queue-type': 'quorum' } } as const;

  // Основные очереди. routing key == имя очереди.
  for (const q of ALL_QUEUES) {
    await ch.assertQueue(q, quorum);
    await ch.bindQueue(q, EXCHANGE, q);
  }

  // Очереди ретраев: у каждой свой topic-exchange; TTL; dead-letter в основной
  // EXCHANGE без переопределения routing key (сохраняется исходный).
  for (const [rq, ttl] of Object.entries(RETRY_TTL_MS) as [RetryQueue, number][]) {
    const rx = retryExchange(rq);
    await ch.assertExchange(rx, 'topic', { durable: true });
    await ch.assertQueue(rq, {
      durable: true,
      arguments: {
        'x-queue-type': 'quorum',
        'x-message-ttl': ttl,
        'x-dead-letter-exchange': EXCHANGE,
      },
    });
    await ch.bindQueue(rq, rx, '#');
  }

  // Мёртвая очередь.
  await ch.assertQueue(DEAD_QUEUE, quorum);
  await ch.bindQueue(DEAD_QUEUE, DLX_EXCHANGE, '#');
}

/** Публикация задачи в основную очередь (routing key == имя очереди). */
export async function publishJob(routingKey: string, msg: JobMessage): Promise<void> {
  const ch = await getChannel();
  ch.publish(EXCHANGE, routingKey, Buffer.from(JSON.stringify(msg)), {
    persistent: true,
    messageId: msg.jobId,
    headers: { traceId: msg.traceId },
  });
}

/**
 * Отправка в очередь ретрая через per-tier exchange: сообщение полежит TTL и
 * вернётся в исходную очередь pipeline по сохранённому routing key.
 */
export async function publishRetry(
  retryQueue: RetryQueue,
  originalRoutingKey: string,
  msg: JobMessage,
): Promise<void> {
  const ch = await getChannel();
  ch.publish(retryExchange(retryQueue), originalRoutingKey, Buffer.from(JSON.stringify(msg)), {
    persistent: true,
    messageId: msg.jobId,
    headers: { traceId: msg.traceId },
  });
}

/** Отправка в мёртвую очередь после исчерпания попыток. */
export async function publishDead(originalRoutingKey: string, msg: JobMessage): Promise<void> {
  const ch = await getChannel();
  ch.publish(DLX_EXCHANGE, originalRoutingKey, Buffer.from(JSON.stringify(msg)), {
    persistent: true,
    messageId: msg.jobId,
  });
}

export async function closeRabbit(): Promise<void> {
  await channel?.close().catch(() => undefined);
  await connection?.close().catch(() => undefined);
  channel = undefined;
  connection = undefined;
}
