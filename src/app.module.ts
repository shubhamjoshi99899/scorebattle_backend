import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { EventBusModule } from './common/eventbus/eventbus.module';
import { RedisModule } from './common/redis/redis.module';
import { IngestionModule } from './modules/ingestion/ingestion.module';
import { IplScraperModule } from './modules/ipl-scraper/ipl-scraper.module';
import { LiveScoreModule } from './modules/live-score/live-score.module';
import { MatchesModule } from './modules/matches/matches.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PointsTableModule } from './modules/points-table/points-table.module';
import { ScorecardModule } from './modules/scorecard/scorecard.module';
import { WebsocketModule } from './modules/websocket/websocket.module';

@Module({
  imports: [
    EventBusModule,
    RedisModule,
    ScheduleModule.forRoot(),
    MongooseModule.forRoot(process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/ipl-live', {
      lazyConnection: true,
    }),
    MatchesModule,
    LiveScoreModule,
    ScorecardModule,
    PointsTableModule,
    NotificationsModule,
    WebsocketModule,
    IngestionModule,
    IplScraperModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
