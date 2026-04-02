import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import axios, { AxiosInstance } from 'axios';
import * as cheerio from 'cheerio';
import { Model } from 'mongoose';
import { RedisService } from '../../common/redis/redis.service';
import { IplTeam, IplTeamDocument } from '../../database/schemas/ipl-team.schema';
import {
  NEWS_CATEGORIES,
  NewsArticle,
  NewsArticleDocument,
  NewsCategory,
} from '../../database/schemas/news.schema';

type NewsQuery = {
  category?: string;
  teamSlug?: string;
  limit?: number;
};

type RawNewsItem = {
  externalId: string;
  title: string;
  summary: string;
  contentSnippet?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  imageSource?: 'feed' | 'publisher-meta' | 'team-logo' | 'category-fallback';
  articleUrl: string;
  sourceName: string;
  sourceType: 'official' | 'aggregator' | 'publisher';
  category: NewsCategory;
  tags?: string[];
  publishedAt: Date;
  isFeatured?: boolean;
  isHighlight?: boolean;
  videoUrl?: string;
  duration?: string;
};

type TeamMatcher = {
  slug: string;
  phrases: string[];
};

@Injectable()
export class NewsService {
  private readonly logger = new Logger(NewsService.name);
  private readonly client: AxiosInstance;
  private readonly requestTimeoutMs = 10000;
  private readonly cacheTtlSeconds = 10 * 60;
  private readonly siteBaseUrl = 'https://www.iplt20.com';
  private readonly googleNewsRssUrl =
    'https://news.google.com/rss/search?q=IPL%20OR%20%22Indian%20Premier%20League%22&hl=en-IN&gl=IN&ceid=IN:en';

  constructor(
    @InjectModel(NewsArticle.name)
    private readonly newsModel: Model<NewsArticleDocument>,
    @InjectModel(IplTeam.name)
    private readonly teamModel: Model<IplTeamDocument>,
    private readonly redisService: RedisService,
  ) {
    this.client = axios.create({
      timeout: this.requestTimeoutMs,
      headers: {
        'user-agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36',
      },
    });
  }

  getSupportedCategories(): readonly NewsCategory[] {
    return NEWS_CATEGORIES;
  }

  async getNews(query: NewsQuery = {}): Promise<NewsArticle[]> {
    const normalizedQuery = this.normalizeQuery(query);
    const cacheKey = `news:list:${await this.getCacheVersion()}:${JSON.stringify(normalizedQuery)}`;
    const cached = await this.getCachedResponse<NewsArticle[]>(cacheKey);
    if (cached) {
      return cached;
    }

    let articles = await this.fetchStoredArticles(normalizedQuery);
    if (!articles.length) {
      await this.syncLatestNews();
      articles = await this.fetchStoredArticles(normalizedQuery);
    }

    await this.cacheResponse(cacheKey, articles);
    return articles;
  }

  async getFeaturedNews(limit = 6): Promise<NewsArticle[]> {
    return this.getNews({ limit, category: undefined }).then((articles) =>
      articles.filter((article) => article.isFeatured).slice(0, limit),
    );
  }

  async getHighlights(limit = 10): Promise<NewsArticle[]> {
    return this.getNews({ category: 'highlight', limit });
  }

  async getNewsByCategory(category: string, limit?: number): Promise<NewsArticle[]> {
    if (!this.isNewsCategory(category)) {
      throw new NotFoundException({
        status: 'error',
        message: `News category ${category} not supported`,
        timestamp: new Date(),
      });
    }

    return this.getNews({ category, limit });
  }

  async getNewsByTeam(teamSlug: string, limit?: number): Promise<NewsArticle[]> {
    return this.getNews({ teamSlug, limit });
  }

  async getNewsBySlug(slug: string): Promise<NewsArticle> {
    const cacheKey = `news:slug:${await this.getCacheVersion()}:${slug}`;
    const cached = await this.getCachedResponse<NewsArticle>(cacheKey);
    if (cached) {
      return cached;
    }

    let article = await this.newsModel.findOne({ slug }).lean().exec();
    if (!article) {
      await this.syncLatestNews();
      article = await this.newsModel.findOne({ slug }).lean().exec();
    }

    if (!article) {
      throw new NotFoundException({
        status: 'error',
        message: `News article ${slug} not found`,
        timestamp: new Date(),
      });
    }

    await this.cacheResponse(cacheKey, article);
    return article;
  }

  async syncLatestNews(): Promise<{ insertedOrUpdated: number; fetched: number }> {
    const fetchedAt = new Date();
    const teamMatchers = await this.buildTeamMatchers();
    const teams = await this.teamModel.find().lean().exec();
    const sources = await Promise.all([
      this.fetchOfficialHighlights().catch((error: unknown) => {
        this.logger.warn(`Official IPL news fetch failed: ${this.getErrorMessage(error)}`);
        return [] as RawNewsItem[];
      }),
      this.fetchGoogleNewsArticles().catch((error: unknown) => {
        this.logger.warn(`Google News fetch failed: ${this.getErrorMessage(error)}`);
        return [] as RawNewsItem[];
      }),
      this.fetchGNewsArticles().catch((error: unknown) => {
        this.logger.warn(`GNews fetch failed: ${this.getErrorMessage(error)}`);
        return [] as RawNewsItem[];
      }),
    ]);

    const items = await this.enrichMissingImages(this.dedupeRawItems(sources.flat()));
    let insertedOrUpdated = 0;

    for (const item of items) {
      const normalized = this.normalizeArticle(item, fetchedAt, teamMatchers, teams);
      await this.newsModel.updateOne(
        { externalId: normalized.externalId },
        {
          $set: normalized,
          $setOnInsert: {
            createdAt: fetchedAt,
          },
        },
        { upsert: true },
      );
      insertedOrUpdated += 1;
    }

    await this.bumpCacheVersion();
    return {
      insertedOrUpdated,
      fetched: items.length,
    };
  }

  private async fetchStoredArticles(query: Required<NewsQuery>): Promise<NewsArticle[]> {
    const filter: Record<string, unknown> = {};
    if (query.category) {
      filter.category = query.category;
    }
    if (query.teamSlug) {
      filter.teamSlugs = query.teamSlug;
    }

    return this.newsModel.find(filter).sort({ publishedAt: -1, updatedAt: -1 }).limit(query.limit).lean().exec();
  }

  private async fetchOfficialHighlights(): Promise<RawNewsItem[]> {
    const urls = [`${this.siteBaseUrl}/videos/highlights`, `${this.siteBaseUrl}/videos/all`];
    const collected: RawNewsItem[] = [];

    for (const url of urls) {
      const response = await this.fetchWithRetry(url);
      const $ = cheerio.load(String(response.data));
      const seen = new Set<string>();

      $('a[href*="/videos/"]').each((_, element) => {
        const href = $(element).attr('href');
        if (!href) {
          return;
        }

        const absoluteUrl = this.toAbsoluteUrl(href);
        if (!absoluteUrl || seen.has(absoluteUrl) || absoluteUrl.endsWith('/videos/all')) {
          return;
        }

        const title =
          $(element).find('h2, h3, h4, .title, .ap-watch-card__title, .content, .vn-txt').first().text().trim() ||
          $(element).attr('title')?.trim() ||
          $(element).text().replace(/\s+/g, ' ').trim();
        if (!title || title.length < 8) {
          return;
        }

        const textBlob = $(element).text().replace(/\s+/g, ' ').trim();
        const imageUrl = this.pickImageUrl($(element));
        const publishedAt = this.extractDateFromText(textBlob) ?? new Date();
        const duration = this.extractDuration(textBlob);
        const isHighlight = absoluteUrl.includes('/highlights') || /highlight/i.test(title);
        const category: NewsCategory = isHighlight ? 'highlight' : 'latest';
        const summary = this.buildSummary(textBlob, title);

        collected.push({
          externalId: `official:${absoluteUrl}`,
          title,
          summary,
          imageUrl,
          thumbnailUrl: imageUrl,
          imageSource: imageUrl ? 'feed' : undefined,
          articleUrl: absoluteUrl,
          sourceName: 'IPLT20',
          sourceType: 'official',
          category,
          tags: isHighlight ? ['official', 'video', 'highlights'] : ['official', 'video'],
          publishedAt,
          isFeatured: isHighlight,
          isHighlight,
          videoUrl: absoluteUrl,
          duration,
        });

        seen.add(absoluteUrl);
      });
    }

    return collected.slice(0, 30);
  }

  private async fetchGoogleNewsArticles(): Promise<RawNewsItem[]> {
    const response = await this.fetchWithRetry(this.googleNewsRssUrl);
    const $ = cheerio.load(String(response.data), { xmlMode: true });
    const items: RawNewsItem[] = [];

    $('item').each((_, element) => {
      const title = $(element).find('title').first().text().trim();
      const link = $(element).find('link').first().text().trim();
      if (!title || !link) {
        return;
      }

      const description = $(element).find('description').first().text().trim();
      const pubDate = $(element).find('pubDate').first().text().trim();
      const sourceName = $(element).find('source').first().text().trim() || 'Google News';
      const cleanedTitle = title.replace(/\s*-\s*[^-]+$/, '').trim();
      const category = this.detectCategoryFromText(`${cleanedTitle} ${description}`);

      items.push({
        externalId: `google:${link}`,
        title: cleanedTitle,
        summary: this.buildSummary(this.decodeHtml(description), cleanedTitle),
        contentSnippet: this.decodeHtml(description),
        articleUrl: link,
        sourceName,
        sourceType: 'aggregator',
        category,
        tags: this.buildTags(cleanedTitle, description, category),
        publishedAt: pubDate ? new Date(pubDate) : new Date(),
        isFeatured: category === 'editor-pick' || category === 'match-report',
      });
    });

    return items.slice(0, 40);
  }

  private async fetchGNewsArticles(): Promise<RawNewsItem[]> {
    const apiKey = process.env.GNEWS_API_KEY;
    if (!apiKey) {
      return [];
    }

    const url = `https://gnews.io/api/v4/search?q=IPL%20OR%20%22Indian%20Premier%20League%22&lang=en&country=in&max=10&apikey=${apiKey}`;
    const response = await this.fetchWithRetry(url);
    const payload = response.data as { articles?: Array<Record<string, unknown>> };
    const articles = Array.isArray(payload.articles) ? payload.articles : [];

    return articles
      .filter((article) => article?.title && article?.url)
      .map((article) => {
        const category = this.detectCategoryFromText(
          `${article.title ?? ''} ${article.description ?? ''} ${article.content ?? ''}`,
        );

        return {
          externalId: `gnews:${article.url}`,
          title: String(article.title).trim(),
          summary: this.buildSummary(
            String(article.description ?? article.content ?? ''),
            String(article.title).trim(),
          ),
          contentSnippet:
            article.content || article.description
              ? String(article.content ?? article.description)
              : undefined,
          imageUrl: article.image ? String(article.image) : undefined,
          thumbnailUrl: article.image ? String(article.image) : undefined,
          imageSource: article.image ? 'feed' : undefined,
          articleUrl: String(article.url),
          sourceName:
            article.source &&
            typeof article.source === 'object' &&
            'name' in article.source &&
            article.source.name
              ? String(article.source.name)
              : 'GNews',
          sourceType: 'aggregator',
          category,
          tags: this.buildTags(
            String(article.title ?? ''),
            String(article.description ?? article.content ?? ''),
            category,
          ),
          publishedAt: article.publishedAt ? new Date(String(article.publishedAt)) : new Date(),
          isFeatured: category === 'editor-pick' || category === 'match-report',
        } satisfies RawNewsItem;
      });
  }

  private normalizeArticle(
    item: RawNewsItem,
    fetchedAt: Date,
    teamMatchers: TeamMatcher[],
    teams: IplTeam[],
  ): Partial<NewsArticle> {
    const title = this.cleanText(item.title);
    const summary = this.cleanText(item.summary);
    const slug = this.buildUniqueSlug(title, item.externalId);
    const combinedText = `${title} ${summary} ${item.contentSnippet ?? ''}`;
    const teamSlugs = this.extractTeamSlugs(combinedText, teamMatchers);
    const imageUrl = item.imageUrl ?? this.pickFallbackImage(item.category, teamSlugs, teams);
    const imageSource = item.imageUrl
      ? item.imageSource ?? 'feed'
      : teamSlugs.length
        ? 'team-logo'
        : 'category-fallback';

    return {
      externalId: item.externalId,
      slug,
      title,
      summary,
      contentSnippet: item.contentSnippet ? this.cleanText(item.contentSnippet) : undefined,
      imageUrl,
      thumbnailUrl: item.thumbnailUrl ?? imageUrl,
      imageSource,
      articleUrl: item.articleUrl,
      sourceName: item.sourceName,
      sourceType: item.sourceType,
      category: item.category,
      tags: item.tags ?? this.buildTags(title, summary, item.category),
      teamSlugs,
      playerNames: [],
      seasonYear: this.extractSeasonYear(combinedText),
      publishedAt: item.publishedAt,
      fetchedAt,
      isFeatured: item.isFeatured ?? false,
      isHighlight: item.isHighlight ?? false,
      videoUrl: item.videoUrl,
      duration: item.duration,
      lastUpdated: fetchedAt,
    };
  }

  private dedupeRawItems(items: RawNewsItem[]): RawNewsItem[] {
    const deduped = new Map<string, RawNewsItem>();
    for (const item of items) {
      if (!item.title || !item.articleUrl) {
        continue;
      }
      deduped.set(item.externalId, item);
    }

    return [...deduped.values()].sort((left, right) => right.publishedAt.getTime() - left.publishedAt.getTime());
  }

  private async enrichMissingImages(items: RawNewsItem[]): Promise<RawNewsItem[]> {
    const enriched = [...items];
    const candidates = enriched.filter(
      (item) => !item.imageUrl && item.sourceType !== 'official' && /^https?:\/\//.test(item.articleUrl),
    );

    await Promise.all(
      candidates.slice(0, 8).map(async (item) => {
        const imageUrl = await this.fetchOgImage(item.articleUrl).catch(() => undefined);
        if (!imageUrl) {
          return;
        }

        item.imageUrl = imageUrl;
        item.thumbnailUrl = imageUrl;
        item.imageSource = 'publisher-meta';
      }),
    );

    return enriched;
  }

  private async buildTeamMatchers(): Promise<TeamMatcher[]> {
    const teams = await this.teamModel.find().lean().exec();

    return teams.map((team) => {
      const phrases = new Set<string>([
        team.name.toLowerCase(),
        team.slug.replace(/-/g, ' ').toLowerCase(),
      ]);

      if (team.shortName && team.shortName.length >= 3) {
        phrases.add(team.shortName.toLowerCase());
      }

      return {
        slug: team.slug,
        phrases: [...phrases],
      };
    });
  }

  private pickFallbackImage(category: NewsCategory, teamSlugs: string[], teams: IplTeam[]): string | undefined {
    if (teamSlugs.length) {
      const team = teams.find((entry) => entry.slug === teamSlugs[0]);
      if (team?.logoUrl) {
        return team.logoUrl;
      }
    }

    const categoryFallbacks: Record<NewsCategory, string> = {
      latest: `${this.siteBaseUrl}/assets/images/teams/ipl-logo-new-old.png`,
      injury: `${this.siteBaseUrl}/assets/images/teams/ipl-logo-new-old.png`,
      transfer: `${this.siteBaseUrl}/assets/images/teams/ipl-logo-new-old.png`,
      stats: `${this.siteBaseUrl}/assets/images/teams/ipl-logo-new-old.png`,
      'editor-pick': `${this.siteBaseUrl}/assets/images/teams/ipl-logo-new-old.png`,
      highlight: `${this.siteBaseUrl}/assets/images/teams/ipl-logo-new-old.png`,
      'match-report': `${this.siteBaseUrl}/assets/images/teams/ipl-logo-new-old.png`,
      preview: `${this.siteBaseUrl}/assets/images/teams/ipl-logo-new-old.png`,
    };

    return categoryFallbacks[category];
  }

  private extractTeamSlugs(text: string, matchers: TeamMatcher[]): string[] {
    const haystack = text.toLowerCase();
    const teamSlugs = new Set<string>();

    for (const matcher of matchers) {
      if (matcher.phrases.some((phrase) => this.containsPhrase(haystack, phrase))) {
        teamSlugs.add(matcher.slug);
      }
    }

    return [...teamSlugs];
  }

  private containsPhrase(text: string, phrase: string): boolean {
    if (!phrase) {
      return false;
    }

    if (phrase.length < 3) {
      return false;
    }

    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`, 'i').test(text);
  }

  private detectCategoryFromText(text: string): NewsCategory {
    const value = text.toLowerCase();

    if (/highlight|watch|video|moment/.test(value)) {
      return 'highlight';
    }
    if (/injury|recover|rehab|fitness|ruled out|strain/.test(value)) {
      return 'injury';
    }
    if (/transfer|trade|auction|release|retention|signing|replacement/.test(value)) {
      return 'transfer';
    }
    if (/stat|numbers|record|average|strike rate|economy|analysis|deep dive/.test(value)) {
      return 'stats';
    }
    if (/preview|predicted|expected xi|what to expect/.test(value)) {
      return 'preview';
    }
    if (/won by|beats|beat|defeat|stuns|thrash|result|report/.test(value)) {
      return 'match-report';
    }
    if (/editor|feature|exclusive|opinion/.test(value)) {
      return 'editor-pick';
    }

    return 'latest';
  }

  private buildTags(title: string, summary: string, category: NewsCategory): string[] {
    const tags = new Set<string>([category, 'ipl']);
    const text = `${title} ${summary}`.toLowerCase();

    if (/auction/.test(text)) {
      tags.add('auction');
    }
    if (/playoff|qualifier|eliminator|final/.test(text)) {
      tags.add('playoffs');
    }
    if (/injury/.test(text)) {
      tags.add('injury');
    }
    if (/video|highlight/.test(text)) {
      tags.add('video');
    }

    return [...tags];
  }

  private normalizeQuery(query: NewsQuery): Required<NewsQuery> {
    const limit = Math.min(Math.max(Number(query.limit ?? 20), 1), 50);
    return {
      category: query.category ?? '',
      teamSlug: query.teamSlug ?? '',
      limit,
    };
  }

  private isNewsCategory(category: string): category is NewsCategory {
    return NEWS_CATEGORIES.includes(category as NewsCategory);
  }

  private async fetchWithRetry(url: string, attempts = 3): Promise<{ data: string | Record<string, unknown> }> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const response = await this.client.get(url);
        return { data: response.data };
      } catch (error) {
        lastError = error;
        this.logger.warn(`News fetch attempt ${attempt} failed for ${url}: ${this.getErrorMessage(error)}`);
      }
    }

    throw lastError;
  }

  private async fetchOgImage(url: string): Promise<string | undefined> {
    const response = await this.client.get<string>(url, {
      maxRedirects: 5,
      validateStatus: (status) => status >= 200 && status < 400,
      responseType: 'text',
    });
    const $ = cheerio.load(String(response.data));
    const ogImage =
      $('meta[property="og:image"]').attr('content') ??
      $('meta[name="twitter:image"]').attr('content') ??
      $('meta[property="og:image:secure_url"]').attr('content') ??
      undefined;

    return ogImage ? this.toAbsoluteUrl(ogImage) : undefined;
  }

  private async getCachedResponse<T>(key: string): Promise<T | null> {
    const cached = await this.redisService.get(key);
    if (!cached) {
      return null;
    }

    try {
      return JSON.parse(cached) as T;
    } catch {
      return null;
    }
  }

  private async cacheResponse(key: string, value: unknown): Promise<void> {
    await this.redisService.set(key, JSON.stringify(value), this.cacheTtlSeconds);
  }

  private async getCacheVersion(): Promise<string> {
    return (await this.redisService.get('news:version')) ?? '0';
  }

  private async bumpCacheVersion(): Promise<void> {
    await this.redisService.set('news:version', String(Date.now()));
  }

  private toAbsoluteUrl(url: string): string {
    if (!url) {
      return '';
    }
    if (url.startsWith('http://') || url.startsWith('https://')) {
      return url;
    }
    return `${this.siteBaseUrl}${url.startsWith('/') ? '' : '/'}${url}`;
  }

  private pickImageUrl(element: cheerio.Cheerio<any>): string | undefined {
    const image = element.find('img').first();
    return (
      image.attr('src') ??
      image.attr('data-src') ??
      image.attr('data-lazy-src') ??
      image.attr('data-image') ??
      undefined
    );
  }

  private extractDateFromText(text: string): Date | null {
    const match = text.match(/(\d{1,2}\s+[A-Za-z]{3},\s+\d{4})/);
    if (!match) {
      return null;
    }

    const parsed = new Date(match[1]);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private extractDuration(text: string): string | undefined {
    return text.match(/\b\d{1,2}:\d{2}\b/)?.[0];
  }

  private buildSummary(text: string, title: string): string {
    const cleaned = this.cleanText(this.decodeHtml(text)).replace(title, '').trim();
    if (!cleaned) {
      return '';
    }

    return cleaned.length > 220 ? `${cleaned.slice(0, 217).trim()}...` : cleaned;
  }

  private decodeHtml(value: string): string {
    return value
      .replace(/<!\[CDATA\[|\]\]>/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private cleanText(value: string): string {
    return value.replace(/\s+/g, ' ').trim();
  }

  private slugify(value: string): string {
    return value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 120);
  }

  private buildUniqueSlug(title: string, externalId: string): string {
    const suffix = this.hashValue(externalId).slice(0, 8);
    const base = this.slugify(title).slice(0, 100);
    return `${base}-${suffix}`;
  }

  private hashValue(value: string): string {
    let hash = 0;
    for (let index = 0; index < value.length; index += 1) {
      hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
    }

    return hash.toString(16);
  }

  private extractSeasonYear(text: string): number | undefined {
    const currentYear = new Date().getFullYear();
    const match = text.match(/\b(20\d{2})\b/);
    if (!match) {
      return currentYear;
    }

    const year = Number(match[1]);
    return Number.isNaN(year) ? currentYear : year;
  }

  private getErrorMessage(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }

    return String(error);
  }
}
