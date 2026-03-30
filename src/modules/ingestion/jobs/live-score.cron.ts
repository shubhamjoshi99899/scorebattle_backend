import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { IngestionOrchestratorService } from '../services/ingestion-orchestrator.service';
import { LiveScoreService } from '../../live-score/live-score.service';

@Injectable()
export class LiveScoreCron {
  private readonly logger = new Logger(LiveScoreCron.name);

  constructor(
    private readonly ingestionOrchestratorService: IngestionOrchestratorService,
    private readonly liveScoreService: LiveScoreService,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async refreshLiveMatchIds(): Promise<void> {
    const matchIds = await this.ingestionOrchestratorService.refreshLiveMatchIds();
    this.logger.log(`Refreshed ${matchIds.length} live match IDs`);
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async pollLiveScores(): Promise<void> {
    this.logger.log('Polling live IPL matches');
    const liveMatches = await this.ingestionOrchestratorService.getCachedLiveMatches();

    if (!liveMatches.length) {
      this.logger.warn('No live match IDs cached; skipping poll cycle');
      return;
    }

    for (const liveMatch of liveMatches) {
      const normalizedPayload = await this.ingestionOrchestratorService.ingest(liveMatch);
      if (!normalizedPayload) {
        this.logger.warn(`No live score payload available for ${liveMatch.matchId}`);
        continue;
      }

      await this.liveScoreService.processIncomingScore(normalizedPayload);
    }
  }
}
