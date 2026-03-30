import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private readonly client: Redis;
  private readonly fallbackStore = new Map<string, string>();
  private fallbackOnly = false;
  private hasLoggedFallbackWarning = false;

  constructor() {
    this.client = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: () => null,
      reconnectOnError: () => false,
    });

    this.client.on('error', () => undefined);
  }

  async get(key: string): Promise<string | null> {
    if (this.fallbackOnly) {
      return this.fallbackStore.get(key) ?? null;
    }

    try {
      await this.client.connect();
      return await this.client.get(key);
    } catch {
      this.markFallbackMode();
      return this.fallbackStore.get(key) ?? null;
    }
  }

  async set(key: string, value: string, ttl?: number): Promise<void> {
    if (this.fallbackOnly) {
      this.setFallbackValue(key, value, ttl);
      return;
    }

    try {
      await this.client.connect();
      if (ttl) {
        await this.client.set(key, value, 'EX', ttl);
        return;
      }

      await this.client.set(key, value);
      return;
    } catch {
      this.markFallbackMode();
      this.setFallbackValue(key, value, ttl);
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client.status !== 'end') {
      await this.client.quit().catch(() => undefined);
    }
  }

  private markFallbackMode(): void {
    this.fallbackOnly = true;
    if (!this.hasLoggedFallbackWarning) {
      this.hasLoggedFallbackWarning = true;
      this.logger.warn('Redis unavailable, using in-memory fallback');
    }
  }

  private setFallbackValue(key: string, value: string, ttl?: number): void {
    this.fallbackStore.set(key, value);
    if (ttl) {
      setTimeout(() => this.fallbackStore.delete(key), ttl * 1000).unref();
    }
  }
}
