import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export const NEWS_CATEGORIES = [
  'latest',
  'injury',
  'transfer',
  'stats',
  'editor-pick',
  'highlight',
  'match-report',
  'preview',
] as const;

export type NewsCategory = (typeof NEWS_CATEGORIES)[number];

@Schema({ collection: 'news', versionKey: false, timestamps: true, strict: false })
export class NewsArticle {
  @Prop({ required: true, unique: true, index: true })
  externalId!: string;

  @Prop({ required: true, unique: true, index: true })
  slug!: string;

  @Prop({ required: true, index: true })
  title!: string;

  @Prop({ default: '' })
  summary!: string;

  @Prop()
  contentSnippet?: string;

  @Prop()
  imageUrl?: string;

  @Prop()
  thumbnailUrl?: string;

  @Prop()
  imageSource?: 'feed' | 'publisher-meta' | 'team-logo' | 'category-fallback';

  @Prop({ required: true })
  articleUrl!: string;

  @Prop({ required: true })
  sourceName!: string;

  @Prop({ required: true, enum: ['official', 'aggregator', 'publisher'] })
  sourceType!: 'official' | 'aggregator' | 'publisher';

  @Prop({ required: true, enum: NEWS_CATEGORIES, index: true })
  category!: NewsCategory;

  @Prop({ type: [String], default: [] })
  tags!: string[];

  @Prop({ type: [String], default: [], index: true })
  teamSlugs!: string[];

  @Prop({ type: [String], default: [] })
  playerNames!: string[];

  @Prop()
  seasonYear?: number;

  @Prop({ required: true, index: true })
  publishedAt!: Date;

  @Prop({ required: true })
  fetchedAt!: Date;

  @Prop({ default: false, index: true })
  isFeatured!: boolean;

  @Prop({ default: false, index: true })
  isHighlight!: boolean;

  @Prop()
  videoUrl?: string;

  @Prop()
  duration?: string;

  @Prop({ default: Date.now })
  lastUpdated!: Date;
}

export type NewsArticleDocument = HydratedDocument<NewsArticle>;

export const NewsArticleSchema = SchemaFactory.createForClass(NewsArticle);
NewsArticleSchema.index({ category: 1, publishedAt: -1 });
NewsArticleSchema.index({ teamSlugs: 1, publishedAt: -1 });
NewsArticleSchema.index({ publishedAt: -1 });
