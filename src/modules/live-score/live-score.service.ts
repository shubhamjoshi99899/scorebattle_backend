import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { EVENTS } from '../../common/constants/events';
import { REDIS_KEYS } from '../../common/constants/redis-keys';
import { EventBusService } from '../../common/eventbus/eventbus.service';
import { RedisService } from '../../common/redis/redis.service';
import { LiveScore, LiveScoreDocument } from '../../database/schemas/live-score.schema';
import type { NormalizedLiveMatchPayload } from '../ingestion/interfaces/live-match-data.interface';

@Injectable()
export class LiveScoreService {
  private readonly logger = new Logger(LiveScoreService.name);
  private readonly ttlInSeconds = 30;

  constructor(
    @InjectModel(LiveScore.name)
    private readonly liveScoreModel: Model<LiveScoreDocument>,
    private readonly redisService: RedisService,
    private readonly eventBusService: EventBusService,
  ) {}

  async getLiveScore(matchId: string): Promise<LiveScore | null> {
    const cacheKey = `${REDIS_KEYS.LIVE_SCORE}:${matchId}`;
    const cachedValue = await this.redisService.get(cacheKey);

    if (cachedValue) {
      try {
        return JSON.parse(cachedValue) as LiveScore;
      } catch {
        this.logger.warn(`Invalid cached live score payload for ${matchId}`);
      }
    }

    const liveScore = await this.liveScoreModel.findOne({ matchId }).lean().exec();

    if (liveScore) {
      await this.redisService.set(cacheKey, JSON.stringify(liveScore), this.ttlInSeconds);
    }

    return liveScore;
  }

  async processIncomingScore(payload: NormalizedLiveMatchPayload): Promise<boolean> {
    const cacheKey = `${REDIS_KEYS.LIVE_SCORE}:${payload.match.matchId}`;
    const previousValue = await this.redisService.get(cacheKey);
    const nextLiveScore = {
      ...payload.liveScore,
      updatedAt: new Date().toISOString(),
    };
    const nextValue = JSON.stringify(nextLiveScore);
    const previousComparable = this.parseComparableScore(previousValue);
    const nextComparable = this.toComparableScore(nextLiveScore);

    await this.liveScoreModel
      .updateOne(
        { matchId: payload.match.matchId },
        {
          $set: {
            ...nextLiveScore,
            updatedAt: new Date(nextLiveScore.updatedAt),
          },
        },
        { upsert: true },
      )
      .exec();
    await this.redisService.set(cacheKey, nextValue, this.ttlInSeconds);

    if (previousComparable === nextComparable) {
      this.logger.debug(`No score change for ${payload.match.matchId}`);
      return false;
    }

    this.eventBusService.emit(EVENTS.SCORE_UPDATED, {
      ...payload,
      liveScore: nextLiveScore,
    });
    this.logger.log(`Score changed for ${payload.match.matchId}; event emitted`);
    return true;
  }

  private parseComparableScore(value: string | null): string | null {
    if (!value) {
      return null;
    }

    try {
      return this.toComparableScore(JSON.parse(value) as LiveScore);
    } catch {
      this.logger.warn('Invalid cached comparable live score payload');
      return null;
    }
  }

  private toComparableScore(score: Pick<LiveScore, 'innings' | 'summary' | 'status' | 'lastEvent'>): string {
    return JSON.stringify({
      innings: score.innings,
      summary: score.summary,
      status: score.status,
      lastEvent: score.lastEvent,
    });
  }
}
