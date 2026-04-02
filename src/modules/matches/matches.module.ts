import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Match, MatchSchema } from '../../database/schemas/match.schema';
import { IngestionModule } from '../ingestion/ingestion.module';
import { IplScraperModule } from '../ipl-scraper/ipl-scraper.module';
import { LiveScoreModule } from '../live-score/live-score.module';
import { ScorecardModule } from '../scorecard/scorecard.module';
import { FrontendController } from './frontend.controller';
import { MatchHistoryController } from './match-history.controller';
import { MatchesController } from './matches.controller';
import { MatchesService } from './matches.service';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Match.name, schema: MatchSchema }]),
    IngestionModule,
    IplScraperModule,
    LiveScoreModule,
    ScorecardModule,
  ],
  controllers: [MatchesController, MatchHistoryController, FrontendController],
  providers: [MatchesService],
  exports: [MongooseModule, MatchesService],
})
export class MatchesModule {}
