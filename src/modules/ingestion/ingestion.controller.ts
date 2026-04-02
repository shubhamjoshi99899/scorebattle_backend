import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiResponse } from '../../common/utils/api-response';
import { PrimaryApiProvider } from './services/primary-api.provider';

@Controller('provider')
export class IngestionController {
  constructor(private readonly primaryApiProvider: PrimaryApiProvider) {}

  @Get('current-matches')
  async getCurrentMatches(@Query() query: Record<string, string | undefined>): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.primaryApiProvider.fetchCurrentMatches(query));
  }

  @Get('ecricscore')
  async getECricScore(@Query() query: Record<string, string | undefined>): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.primaryApiProvider.fetchECricScore(query));
  }

  @Get('series')
  async getSeries(@Query() query: Record<string, string | undefined>): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.primaryApiProvider.fetchSeries(query));
  }

  @Get('matches')
  async getMatches(@Query() query: Record<string, string | undefined>): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.primaryApiProvider.fetchMatches(query));
  }

  @Get('players')
  async getPlayers(@Query() query: Record<string, string | undefined>): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.primaryApiProvider.fetchPlayers(query));
  }

  @Get('series/:id')
  async getSeriesInfo(
    @Param('id') id: string,
    @Query() query: Record<string, string | undefined>,
  ): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.primaryApiProvider.fetchSeriesInfo(id, query));
  }

  @Get('matches/:id')
  async getMatchInfo(
    @Param('id') id: string,
    @Query() query: Record<string, string | undefined>,
  ): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.primaryApiProvider.fetchMatchInfo(id, query));
  }

  @Get('matches/:id/score')
  async getMatchScoreById(@Param('id') id: string): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.primaryApiProvider.fetchScoreByMatchId(id));
  }

  @Get('match-history')
  async getMatchHistory(): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.primaryApiProvider.fetchMatchHistory());
  }

  @Get('match-tracking')
  async getMatchTracking(): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.primaryApiProvider.fetchDailyMatchTracking());
  }

  @Post('admin/match-tracking/prepare-today')
  async prepareTodayMatchTracking(): Promise<ApiResponse<{ message: string }>> {
    await this.primaryApiProvider.prepareTodayMatchTracking();
    return new ApiResponse({ message: 'Today match tracking prepared' });
  }

  @Post('admin/match-tracking/refresh')
  async refreshTodayMatchTracking(): Promise<ApiResponse<{ message: string }>> {
    await this.primaryApiProvider.refreshTodayTrackedMatchStates();
    return new ApiResponse({ message: 'Today match tracking refreshed' });
  }

  @Post('admin/match-tracking/retry/:id')
  async retryTrackedMatch(@Param('id') id: string): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.primaryApiProvider.retryTrackedMatch(id));
  }

  @Get('match-history/:id')
  async getMatchHistoryById(@Param('id') id: string): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.primaryApiProvider.fetchMatchHistory(id));
  }

  @Get('players/:id')
  async getPlayerInfo(
    @Param('id') id: string,
    @Query() query: Record<string, string | undefined>,
  ): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.primaryApiProvider.fetchPlayerInfo(id, query));
  }

  @Post('admin/history/publish')
  async publishMatchHistory(): Promise<ApiResponse<{ message: string }>> {
    await this.primaryApiProvider.syncSeriesScheduleFromApi();
    await this.primaryApiProvider.publishCompletedMatchesToHistory();

    return new ApiResponse({
      message: 'Ended IPL matches have been published to match history',
    });
  }
}
