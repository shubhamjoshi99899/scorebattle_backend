import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ApiResponse } from '../../common/utils/api-response';
import { LiveScore } from '../../database/schemas/live-score.schema';
import { LiveScoreService } from './live-score.service';

@Controller('matches')
export class LiveScoreController {
  constructor(private readonly liveScoreService: LiveScoreService) {}

  @Get(':id/score')
  async getLiveScore(@Param('id') id: string): Promise<ApiResponse<LiveScore>> {
    const liveScore = await this.liveScoreService.getLiveScore(id);

    if (!liveScore) {
      throw new NotFoundException({
        status: 'error',
        message: `Live score for match ${id} not found`,
        timestamp: new Date(),
      });
    }

    return new ApiResponse(liveScore);
  }
}
