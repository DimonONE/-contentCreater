// Минимальная декларация типов для redlock@5 beta (пакет не поставляет .d.ts).
declare module 'redlock' {
  import type { Redis } from 'ioredis';
  export interface Lock {
    release(): Promise<unknown>;
  }
  export interface RedlockOptions {
    retryCount?: number;
    retryDelay?: number;
    retryJitter?: number;
  }
  export default class Redlock {
    constructor(clients: Redis[], options?: RedlockOptions);
    acquire(resources: string[], duration: number): Promise<Lock>;
  }
}
