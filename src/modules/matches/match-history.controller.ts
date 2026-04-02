import { Controller, Get, Param } from '@nestjs/common';
import { ApiResponse } from '../../common/utils/api-response';
import { PrimaryApiProvider } from '../ingestion/services/primary-api.provider';

@Controller('match-history')
export class MatchHistoryController {
  constructor(private readonly primaryApiProvider: PrimaryApiProvider) {}

  @Get()
  async findAll(): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.primaryApiProvider.fetchMatchHistory());
  }

  @Get(':id')
  async findByMatchId(@Param('id') id: string): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.primaryApiProvider.fetchMatchHistory(id));
  }
}
