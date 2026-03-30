import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Scorecard, ScorecardSchema } from '../../database/schemas/scorecard.schema';
import { ScorecardController } from './scorecard.controller';
import { ScorecardService } from './scorecard.service';

@Module({
  imports: [MongooseModule.forFeature([{ name: Scorecard.name, schema: ScorecardSchema }])],
  controllers: [ScorecardController],
  providers: [ScorecardService],
  exports: [MongooseModule, ScorecardService],
})
export class ScorecardModule {}
