import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrimaryApiProvider } from '../services/primary-api.provider';

@Injectable()
export class MatchHistoryCron {
  private readonly logger = new Logger(MatchHistoryCron.name);

  constructor(private readonly primaryApiProvider: PrimaryApiProvider) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async refreshCurrentMatchDetails(): Promise<void> {
    await this.primaryApiProvider.refreshCurrentMatchDetails();
    this.logger.log('Refreshed current IPL match details cache');
  }

  @Cron('0 2 * * *', {
    timeZone: 'Asia/Kolkata',
  })
  async syncSeriesAndPublishHistory(): Promise<void> {
    await this.primaryApiProvider.syncSeriesScheduleFromApi();
    await this.primaryApiProvider.publishCompletedMatchesToHistory();
    this.logger.log('Synced IPL series schedule and published ended matches to history');
  }
}
