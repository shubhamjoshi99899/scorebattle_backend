import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ApiResponse } from '../../common/utils/api-response';
import { MatchesService } from './matches.service';

@Controller()
export class FrontendController {
  constructor(private readonly matchesService: MatchesService) {}

  @Get('home')
  async getHome(): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.matchesService.getHomeData());
  }

  @Get('current-match')
  async getCurrentMatch(): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.matchesService.getCurrentMatch());
  }

  @Get('fixtures')
  async getFixtures(): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.matchesService.getFixturesData());
  }

  @Get('results')
  async getResults(): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.matchesService.getResultsData());
  }

  @Get('teams/:slug')
  async getTeamBySlug(@Param('slug') slug: string): Promise<ApiResponse<unknown>> {
    const team = await this.matchesService.getTeamProfile(slug);
    if (!team) {
      throw new NotFoundException({
        status: 'error',
        message: `Team ${slug} not found`,
        timestamp: new Date(),
      });
    }

    return new ApiResponse(team);
  }

  @Get('matches/:id/summary')
  async getMatchSummary(@Param('id') id: string): Promise<ApiResponse<unknown>> {
    const summary = await this.matchesService.getMatchSummary(id);
    if (!summary) {
      throw new NotFoundException({
        status: 'error',
        message: `Match ${id} not found`,
        timestamp: new Date(),
      });
    }

    return new ApiResponse(summary);
  }

  @Get('matches/:id/score-resolved')
  async getResolvedMatchScore(@Param('id') id: string): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.matchesService.getResolvedMatchScore(id));
  }
}
