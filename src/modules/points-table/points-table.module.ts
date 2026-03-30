import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  PointsTableEntry,
  PointsTableEntrySchema,
} from '../../database/schemas/points-table.schema';
import { IplScraperModule } from '../ipl-scraper/ipl-scraper.module';
import { PointsTableController } from './points-table.controller';
import { PointsTableService } from './points-table.service';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: PointsTableEntry.name, schema: PointsTableEntrySchema }]),
    IplScraperModule,
  ],
  controllers: [PointsTableController],
  providers: [PointsTableService],
  exports: [PointsTableService],
})
export class PointsTableModule {}
