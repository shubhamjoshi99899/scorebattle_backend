import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { LiveScore, LiveScoreSchema } from '../../database/schemas/live-score.schema';
import { LiveScoreController } from './live-score.controller';
import { LiveScoreService } from './live-score.service';

@Module({
  imports: [MongooseModule.forFeature([{ name: LiveScore.name, schema: LiveScoreSchema }])],
  controllers: [LiveScoreController],
  providers: [LiveScoreService],
  exports: [LiveScoreService],
})
export class LiveScoreModule {}
