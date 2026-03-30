import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { IplSeason, IplSeasonSchema } from '../../database/schemas/ipl-season.schema';
import {
  IplPointsTable,
  IplPointsTableSchema,
} from '../../database/schemas/ipl-points-table.schema';
import {
  PointsTableEntry,
  PointsTableEntrySchema,
} from '../../database/schemas/points-table.schema';
import { IplPlayoff, IplPlayoffSchema } from '../../database/schemas/ipl-playoff.schema';
import { IplSquad, IplSquadSchema } from '../../database/schemas/ipl-squad.schema';
import { IplTeam, IplTeamSchema } from '../../database/schemas/ipl-team.schema';
import { IplScraperController } from './ipl-scraper.controller';
import { IplScraperCron } from './jobs/ipl-scraper.cron';
import { IplScraperService } from './ipl-scraper.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: IplSeason.name, schema: IplSeasonSchema },
      { name: IplPointsTable.name, schema: IplPointsTableSchema },
      { name: PointsTableEntry.name, schema: PointsTableEntrySchema },
      { name: IplPlayoff.name, schema: IplPlayoffSchema },
      { name: IplSquad.name, schema: IplSquadSchema },
      { name: IplTeam.name, schema: IplTeamSchema },
    ]),
  ],
  controllers: [IplScraperController],
  providers: [IplScraperService, IplScraperCron],
  exports: [IplScraperService],
})
export class IplScraperModule {}
