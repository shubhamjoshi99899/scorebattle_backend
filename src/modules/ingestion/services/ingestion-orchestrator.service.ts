import { Injectable, Logger } from '@nestjs/common';
import { REDIS_KEYS } from '../../../common/constants/redis-keys';
import { RedisService } from '../../../common/redis/redis.service';
import type {
  IngestionMatchTarget,
  NormalizedLiveScoreData,
  NormalizedLiveMatchPayload,
} from '../interfaces/live-match-data.interface';
import { PrimaryApiProvider } from './primary-api.provider';

@Injectable()
export class IngestionOrchestratorService {
  private readonly logger = new Logger(IngestionOrchestratorService.name);

  constructor(
    private readonly primaryApiProvider: PrimaryApiProvider,
    private readonly redisService: RedisService,
  ) {}

  async ingest(target: IngestionMatchTarget): Promise<NormalizedLiveMatchPayload | null> {
    try {
      const primaryData = await this.primaryApiProvider.fetchMatch(target);

      if (this.isValidPayload(primaryData) && this.isFresh(primaryData.liveScore)) {
        await this.cachePayload(target.matchId, primaryData);
        return primaryData;
      }

      this.logger.warn(`Primary API returned invalid data for ${target.matchId}`);
      return await this.getCachedPayload(target.matchId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown ingestion failure';
      this.logger.warn(`Primary API failed for ${target.matchId}: ${message}`);
      return await this.getCachedPayload(target.matchId);
    }
  }

  async refreshLiveMatchIds(): Promise<string[]> {
    try {
      const matchIds = await this.primaryApiProvider.getLiveMatches();
      await this.redisService.set(REDIS_KEYS.LIVE_MATCH_IDS, JSON.stringify(matchIds), 60);
      return matchIds;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown live match refresh failure';
      this.logger.warn(`Live match refresh failed: ${message}`);
      return this.getCachedLiveMatchIds();
    }
  }

  async getCachedLiveMatches(): Promise<IngestionMatchTarget[]> {
    const matchIds = await this.getCachedLiveMatchIds();
    return matchIds.map((matchId) => ({ matchId }));
  }

  private isValidPayload(
    payload: NormalizedLiveMatchPayload | null,
  ): payload is NormalizedLiveMatchPayload {
    return Boolean(payload?.match?.matchId && payload?.liveScore?.innings.length);
  }

  private isFresh(data: NormalizedLiveScoreData | null | undefined): boolean {
    if (!data?.innings?.length) {
      return false;
    }

    return data.innings.some((inning) => inning.runs > 0 || inning.overs > 0);
  }

  private async cachePayload(matchId: string, payload: NormalizedLiveMatchPayload): Promise<void> {
    const key = `${REDIS_KEYS.INGESTION_PAYLOAD}:${matchId}`;
    await this.redisService.set(key, JSON.stringify(payload), 120);
  }

  private async getCachedPayload(matchId: string): Promise<NormalizedLiveMatchPayload | null> {
    const key = `${REDIS_KEYS.INGESTION_PAYLOAD}:${matchId}`;
    const cachedValue = await this.redisService.get(key);
    if (!cachedValue) {
      return null;
    }

    try {
      const parsed = JSON.parse(cachedValue) as NormalizedLiveMatchPayload;
      return this.isValidPayload(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  private async getCachedLiveMatchIds(): Promise<string[]> {
    const cachedValue = await this.redisService.get(REDIS_KEYS.LIVE_MATCH_IDS);
    if (!cachedValue) {
      return [];
    }

    try {
      const parsed = JSON.parse(cachedValue) as string[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
}
