import { Controller, Get, Param } from '@nestjs/common';
import { ApiResponse } from '../../common/utils/api-response';
import { Scorecard } from '../../database/schemas/scorecard.schema';
import { ScorecardService } from './scorecard.service';

@Controller('matches')
export class ScorecardController {
  constructor(private readonly scorecardService: ScorecardService) {}

  @Get(':id/scorecard')
  async getScorecard(@Param('id') id: string): Promise<ApiResponse<Scorecard[]>> {
    const scorecard = await this.scorecardService.findByMatchId(id);
    return new ApiResponse(scorecard ? [scorecard] : []);
  }
}
