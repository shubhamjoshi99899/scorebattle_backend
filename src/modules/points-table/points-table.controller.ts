import { Controller, Get, Param, ParseIntPipe } from '@nestjs/common';
import { ApiResponse } from '../../common/utils/api-response';
import { PointsTableEntry } from '../../database/schemas/points-table.schema';
import { PointsTableResponseRow } from '../ipl-scraper/interfaces/ipl-team-response.interface';
import { PointsTableService } from './points-table.service';

@Controller('points-table')
export class PointsTableController {
  constructor(private readonly pointsTableService: PointsTableService) {}

  @Get()
  async getTable(): Promise<ApiResponse<PointsTableEntry[]>> {
    const table = await this.pointsTableService.getTable();
    return new ApiResponse(table);
  }

  @Get(':year')
  async getTableByYear(@Param('year', ParseIntPipe) year: number): Promise<ApiResponse<PointsTableResponseRow[]>> {
    const table = await this.pointsTableService.getTableByYear(year);
    return new ApiResponse(table);
  }
}
