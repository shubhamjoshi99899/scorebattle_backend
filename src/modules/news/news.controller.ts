import { Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiResponse } from '../../common/utils/api-response';
import { NewsService } from './news.service';

@Controller('news')
export class NewsController {
  constructor(private readonly newsService: NewsService) {}

  @Get()
  async getNews(
    @Query('category') category?: string,
    @Query('teamSlug') teamSlug?: string,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.newsService.getNews({ category, teamSlug, limit }));
  }

  @Get('featured')
  async getFeatured(
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.newsService.getFeaturedNews(limit));
  }

  @Get('highlights')
  async getHighlights(
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.newsService.getHighlights(limit));
  }

  @Get('categories/:category')
  async getByCategory(
    @Param('category') category: string,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.newsService.getNewsByCategory(category, limit));
  }

  @Get('teams/:slug')
  async getByTeam(
    @Param('slug') slug: string,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.newsService.getNewsByTeam(slug, limit));
  }

  @Get('categories')
  async getCategories(): Promise<ApiResponse<unknown>> {
    return new ApiResponse(this.newsService.getSupportedCategories());
  }

  @Get(':slug')
  async getBySlug(@Param('slug') slug: string): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.newsService.getNewsBySlug(slug));
  }

  @Post('sync')
  async syncNews(): Promise<ApiResponse<unknown>> {
    return new ApiResponse(await this.newsService.syncLatestNews());
  }
}
