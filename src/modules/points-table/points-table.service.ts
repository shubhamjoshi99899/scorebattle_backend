import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  PointsTableEntry,
  PointsTableEntryDocument,
} from '../../database/schemas/points-table.schema';
import { IplScraperService } from '../ipl-scraper/ipl-scraper.service';
import { PointsTableResponseRow } from '../ipl-scraper/interfaces/ipl-team-response.interface';

@Injectable()
export class PointsTableService {
  constructor(
    @InjectModel(PointsTableEntry.name)
    private readonly pointsTableModel: Model<PointsTableEntryDocument>,
    private readonly iplScraperService: IplScraperService,
  ) {}

  async getTable(): Promise<PointsTableEntry[]> {
    return this.pointsTableModel.find().sort({ seasonYear: -1, position: 1, team: 1 }).lean().exec();
  }

  async getTableByYear(year: number): Promise<PointsTableResponseRow[]> {
    return this.iplScraperService.getPointsTable(year);
  }
}
