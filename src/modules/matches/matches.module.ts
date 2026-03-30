import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Match, MatchSchema } from '../../database/schemas/match.schema';
import { IngestionModule } from '../ingestion/ingestion.module';
import { MatchesController } from './matches.controller';
import { MatchesService } from './matches.service';

@Module({
  imports: [MongooseModule.forFeature([{ name: Match.name, schema: MatchSchema }]), IngestionModule],
  controllers: [MatchesController],
  providers: [MatchesService],
  exports: [MongooseModule, MatchesService],
})
export class MatchesModule {}
