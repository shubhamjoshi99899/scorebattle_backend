import { Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiResponse } from '../../common/utils/api-response';
import type { TeamMasterQuery } from './interfaces/ipl-team-response.interface';
import { IplScraperService } from './ipl-scraper.service';

@Controller('ipl')
export class IplScraperController {
  constructor(private readonly iplScraperService: IplScraperService) {}

  @Get(':year/points-table')
  async getPointsTable(@Param('year', ParseIntPipe) year: number): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.iplScraperService.getPointsTable(year));
  }

  @Get(':year/playoffs')
  async getPlayoffs(@Param('year', ParseIntPipe) year: number): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.iplScraperService.getPlayoffs(year));
  }

  @Get(':year/squads')
  async getSquads(@Param('year', ParseIntPipe) year: number): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.iplScraperService.getSquads(year));
  }

  @Get(':year/teams/master')
  async getTeamMasterData(
    @Param('year', ParseIntPipe) year: number,
    @Query() query: TeamMasterQuery,
  ): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.iplScraperService.getTeamMasterData(year, query));
  }

  @Get('teams')
  async getTeams(): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.iplScraperService.getTeams());
  }

  @Post('scrape/:year')
  async scrapeSeason(@Param('year', ParseIntPipe) year: number): Promise<ApiResponse<{ message: string }>> {
    await this.iplScraperService.scrapeSeason(year, { force: true });

    return new ApiResponse({
      message: `IPL ${year} scrape completed`,
    });
  }
}
