import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { NewsService } from '../news.service';

@Injectable()
export class NewsCron {
  private readonly logger = new Logger(NewsCron.name);

  constructor(private readonly newsService: NewsService) {}

  @Cron(CronExpression.EVERY_30_MINUTES, {
    timeZone: 'Asia/Kolkata',
  })
  async syncNews(): Promise<void> {
    const result = await this.newsService.syncLatestNews();
    this.logger.log(`Synced news feed with ${result.insertedOrUpdated} upserts from ${result.fetched} fetched items`);
  }
}
