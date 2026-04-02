import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { IngestionOrchestratorService } from '../services/ingestion-orchestrator.service';
import { PrimaryApiProvider } from '../services/primary-api.provider';
import { LiveScoreService } from '../../live-score/live-score.service';

@Injectable()
export class LiveScoreCron implements OnModuleInit {
  private readonly logger = new Logger(LiveScoreCron.name);

  constructor(
    private readonly ingestionOrchestratorService: IngestionOrchestratorService,
    private readonly primaryApiProvider: PrimaryApiProvider,
    private readonly liveScoreService: LiveScoreService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.primaryApiProvider.prepareTodayMatchTracking();
      await this.primaryApiProvider.refreshTodayTrackedMatchStates();
      this.logger.log('Bootstrapped daily tracking on startup');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown startup bootstrap failure';
      this.logger.warn(`Startup tracking bootstrap failed: ${message}`);
    }
  }

  @Cron(CronExpression.EVERY_10_MINUTES, {
    timeZone: 'Asia/Kolkata',
  })
  async refreshTrackedMatchStates(): Promise<void> {
    const trackedMatches = await this.primaryApiProvider.refreshTodayTrackedMatchStates();
    this.logger.log(`Refreshed ${trackedMatches.length} tracked IPL matches`);
  }

  @Cron('0 5 0 * * *', {
    timeZone: 'Asia/Kolkata',
  })
  async prepareTodayMatches(): Promise<void> {
    const trackedMatches = await this.primaryApiProvider.prepareTodayMatchTracking();
    this.logger.log(`Prepared ${trackedMatches.length} matches for today tracking`);
  }

  @Cron('0 */3 * * * *', {
    timeZone: 'Asia/Kolkata',
  })
  async pollLiveScores(): Promise<void> {
    this.logger.log('Polling tracked live IPL matches');
    let liveMatches = await this.primaryApiProvider.getTrackedLiveMatches();

    if (!liveMatches.length) {
      await this.primaryApiProvider.refreshTodayTrackedMatchStates();
      liveMatches = await this.primaryApiProvider.getTrackedLiveMatches();
      if (!liveMatches.length) {
        this.logger.warn('No tracked live matches available; skipping poll cycle');
        return;
      }
    }

    for (const liveMatch of liveMatches) {
      const normalizedPayload = await this.ingestionOrchestratorService.ingest({ matchId: liveMatch.matchId });
      if (!normalizedPayload) {
        const message = `No live score payload available for ${liveMatch.matchId}`;
        this.logger.warn(message);
        await this.primaryApiProvider.markTrackedLiveScoreFailure(liveMatch.matchId, message);
        continue;
      }

      if (normalizedPayload.liveScore.status?.toUpperCase() === 'COMPLETED') {
        this.logger.log(`Skipping completed match ${liveMatch.matchId} during live poll`);
        await this.primaryApiProvider.markTrackedLiveScoreFetch(liveMatch.matchId, false);
        continue;
      }

      try {
        const changed = await this.liveScoreService.processIncomingScore(normalizedPayload);
        await this.primaryApiProvider.markTrackedLiveScoreFetch(liveMatch.matchId, changed);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown live score processing failure';
        this.logger.warn(`Live score processing failed for ${liveMatch.matchId}: ${message}`);
        await this.primaryApiProvider.markTrackedLiveScoreFailure(liveMatch.matchId, message);
      }
    }
  }
}
