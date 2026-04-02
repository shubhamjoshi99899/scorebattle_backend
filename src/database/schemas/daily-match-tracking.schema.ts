import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'daily_match_tracking', versionKey: false, timestamps: true })
export class DailyMatchTracking {
  @Prop({ required: true, index: true })
  date!: string;

  @Prop({ required: true, index: true })
  seriesId!: string;

  @Prop({ required: true, unique: true, index: true })
  matchId!: string;

  @Prop({ required: true })
  startTime!: Date;

  @Prop({ required: true, default: 'SCHEDULED', index: true })
  state!: string;

  @Prop()
  lastMatchInfoFetchedAt?: Date;

  @Prop()
  lastLiveScoreFetchedAt?: Date;

  @Prop()
  lastLiveScoreChangedAt?: Date;

  @Prop()
  lastKnownStatus?: string;

  @Prop()
  lastMatchInfoError?: string;

  @Prop()
  lastMatchInfoErrorAt?: Date;

  @Prop()
  lastLiveScoreError?: string;

  @Prop()
  lastLiveScoreErrorAt?: Date;

  @Prop({ required: true, default: 0 })
  consecutiveMatchInfoFailures!: number;

  @Prop({ required: true, default: 0 })
  consecutiveLiveScoreFailures!: number;

  @Prop({ required: true, default: true, index: true })
  pollingEnabled!: boolean;

  @Prop({ required: true, default: Date.now })
  updatedAt!: Date;
}

export type DailyMatchTrackingDocument = HydratedDocument<DailyMatchTracking>;

export const DailyMatchTrackingSchema = SchemaFactory.createForClass(DailyMatchTracking);
DailyMatchTrackingSchema.index({ date: 1, seriesId: 1, startTime: 1 });
