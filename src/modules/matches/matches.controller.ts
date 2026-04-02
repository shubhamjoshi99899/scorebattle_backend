import { Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { ApiResponse } from '../../common/utils/api-response';
import { Match } from '../../database/schemas/match.schema';
import { MatchesQueryDto } from './dto/matches-query.dto';
import { MatchesGroupedResponse } from './interfaces/matches-grouped-response.interface';
import { MatchesService } from './matches.service';

@Controller('matches')
export class MatchesController {
  constructor(private readonly matchesService: MatchesService) {}

  @Get()
  async findAll(@Query() query: MatchesQueryDto): Promise<ApiResponse<Match[] | MatchesGroupedResponse>> {
    const matches = await this.matchesService.findAll(query.status, query.view);
    return new ApiResponse(matches);
  }

  @Get(':id')
  async findById(@Param('id') id: string): Promise<ApiResponse<Match>> {
    const match = await this.matchesService.findByMatchId(id);

    if (!match) {
      throw new NotFoundException({
        status: 'error',
        message: `Match ${id} not found`,
        timestamp: new Date(),
      });
    }

    return new ApiResponse(match);
  }
}
