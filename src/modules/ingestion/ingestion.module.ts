import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  CurrentMatchDetail,
  CurrentMatchDetailSchema,
} from '../../database/schemas/current-match-detail.schema';
import { Match, MatchSchema } from '../../database/schemas/match.schema';
import { MatchHistory, MatchHistorySchema } from '../../database/schemas/match-history.schema';
import { LiveScoreModule } from '../live-score/live-score.module';
import { IngestionController } from './ingestion.controller';
import { LiveScoreCron } from './jobs/live-score.cron';
import { MatchHistoryCron } from './jobs/match-history.cron';
import { IngestionOrchestratorService } from './services/ingestion-orchestrator.service';
import { PrimaryApiProvider } from './services/primary-api.provider';

@Module({
  imports: [
    LiveScoreModule,
    MongooseModule.forFeature([
      { name: Match.name, schema: MatchSchema },
      { name: CurrentMatchDetail.name, schema: CurrentMatchDetailSchema },
      { name: MatchHistory.name, schema: MatchHistorySchema },
    ]),
  ],
  controllers: [IngestionController],
  providers: [PrimaryApiProvider, IngestionOrchestratorService, LiveScoreCron, MatchHistoryCron],
  exports: [IngestionOrchestratorService, PrimaryApiProvider],
})
export class IngestionModule {}
