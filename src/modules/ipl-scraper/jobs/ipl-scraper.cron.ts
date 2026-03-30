import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { IplScraperService } from '../ipl-scraper.service';

@Injectable()
export class IplScraperCron {
  private readonly logger = new Logger(IplScraperCron.name);

  constructor(private readonly iplScraperService: IplScraperService) {}

  @Cron(CronExpression.EVERY_DAY_AT_2AM, {
    timeZone: 'Asia/Kolkata',
  })
  async syncCurrentSeason(): Promise<void> {
    const year = this.iplScraperService.getCurrentSeasonYear();
    await this.iplScraperService.scrapeSeason(year, { force: true });
    this.logger.log(`Synced IPL ${year} scraper data`);
  }
}
