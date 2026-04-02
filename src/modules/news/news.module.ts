import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { IplTeam, IplTeamSchema } from '../../database/schemas/ipl-team.schema';
import { NewsArticle, NewsArticleSchema } from '../../database/schemas/news.schema';
import { NewsController } from './news.controller';
import { NewsCron } from './jobs/news.cron';
import { NewsService } from './news.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: NewsArticle.name, schema: NewsArticleSchema },
      { name: IplTeam.name, schema: IplTeamSchema },
    ]),
  ],
  controllers: [NewsController],
  providers: [NewsService, NewsCron],
  exports: [NewsService],
})
export class NewsModule {}
