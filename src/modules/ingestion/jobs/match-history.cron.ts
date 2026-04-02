import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrimaryApiProvider } from '../services/primary-api.provider';

@Injectable()
export class MatchHistoryCron {
  private readonly logger = new Logger(MatchHistoryCron.name);

  constructor(private readonly primaryApiProvider: PrimaryApiProvider) {}

  @Cron('0 2 * * *', {
    timeZone: 'Asia/Kolkata',
  })
  async syncSeriesAndPublishHistory(): Promise<void> {
    await this.primaryApiProvider.syncSeriesScheduleFromApi();
    await this.primaryApiProvider.prepareTodayMatchTracking();
    await this.primaryApiProvider.publishCompletedMatchesToHistory();
    this.logger.log('Synced IPL series schedule, prepared tracking, and published ended matches to history');
  }
}
