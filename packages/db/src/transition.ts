/**
 * transition(entity, from, to) с оптимистичной блокировкой (ТЗ 5):
 *   UPDATE … SET status = :to WHERE id = :id AND status = :from
 * Если затронуто 0 строк — переход недопустим или произошла гонка.
 * Каждый успешный переход уходит событием в панель (через publisher).
 */
import {
  canTransition,
  CLIP_TRANSITIONS,
  CLIP_VARIANT_TRANSITIONS,
  EntityType,
  EventType,
  PUBLICATION_TRANSITIONS,
  SOURCE_TRANSITIONS,
  type AppEvent,
  type TransitionMap,
} from '@content-move/shared';
import { prisma } from './client.js';

export type EventPublisher = (event: AppEvent) => void | Promise<void>;

export class InvalidTransitionError extends Error {
  constructor(entityType: string, from: string, to: string) {
    super(`Недопустимый переход ${entityType}: ${from} → ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export class TransitionConflictError extends Error {
  constructor(entityType: string, id: string, from: string, to: string) {
    super(`Конфликт перехода ${entityType}#${id}: ожидался статус ${from} для → ${to}`);
    this.name = 'TransitionConflictError';
  }
}

interface EntityConfig {
  map: TransitionMap<string>;
  eventType: (typeof EntityType)[keyof typeof EntityType];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delegate: { updateMany: (args: any) => Promise<{ count: number }> };
}

function configFor(entityType: EntityConfig['eventType']): EntityConfig {
  switch (entityType) {
    case EntityType.SOURCE:
      return { map: SOURCE_TRANSITIONS, eventType: EntityType.SOURCE, delegate: prisma.sourceVideo };
    case EntityType.CLIP:
      return { map: CLIP_TRANSITIONS, eventType: EntityType.CLIP, delegate: prisma.clip };
    case EntityType.CLIP_VARIANT:
      return {
        map: CLIP_VARIANT_TRANSITIONS,
        eventType: EntityType.CLIP_VARIANT,
        delegate: prisma.clipVariant,
      };
    case EntityType.PUBLICATION:
      return {
        map: PUBLICATION_TRANSITIONS,
        eventType: EntityType.PUBLICATION,
        delegate: prisma.publication,
      };
    default:
      throw new Error(`Неизвестный тип сущности: ${entityType}`);
  }
}

export interface TransitionOptions {
  /** Дополнительные поля, записываемые атомарно вместе со сменой статуса. */
  data?: Record<string, unknown>;
  /** Публикатор realtime-события (обычно — Redis pub). */
  publisher?: EventPublisher;
}

/**
 * Выполняет переход статуса. Бросает InvalidTransitionError (недопустимо по
 * стейт-машине) или TransitionConflictError (строка уже в другом статусе).
 */
export async function transition(
  entityType: EntityConfig['eventType'],
  entityId: string,
  from: string,
  to: string,
  opts: TransitionOptions = {},
): Promise<void> {
  const cfg = configFor(entityType);

  if (!canTransition(cfg.map, from, to)) {
    throw new InvalidTransitionError(entityType, from, to);
  }

  const result = await cfg.delegate.updateMany({
    where: { id: entityId, status: from },
    data: { status: to, ...(opts.data ?? {}) },
  });

  if (result.count === 0) {
    throw new TransitionConflictError(entityType, entityId, from, to);
  }

  if (opts.publisher) {
    await opts.publisher({
      type: EventType.ENTITY_STATUS,
      entityType: cfg.eventType,
      entityId,
      from,
      to,
      at: new Date().toISOString(),
    });
  }
}

/**
 * Вариант «мягкого» перехода: если строка уже в целевом статусе — не бросает
 * (идемпотентность при повторной доставке сообщения).
 */
export async function transitionIdempotent(
  entityType: EntityConfig['eventType'],
  entityId: string,
  from: string,
  to: string,
  opts: TransitionOptions = {},
): Promise<boolean> {
  try {
    await transition(entityType, entityId, from, to, opts);
    return true;
  } catch (e) {
    if (e instanceof TransitionConflictError) return false;
    throw e;
  }
}
