import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';

@Schema({ collection: 'match_history', versionKey: false })
export class MatchHistory {
  @Prop({ required: true, unique: true, index: true })
  matchId!: string;

  @Prop({ required: true, index: true })
  seriesId!: string;

  @Prop({ required: true })
  status!: string;

  @Prop({ required: true, default: true, index: true })
  matchEnded!: boolean;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  responsePayload!: Record<string, unknown>;

  @Prop({ required: true })
  publishedAt!: Date;
}

export type MatchHistoryDocument = HydratedDocument<MatchHistory>;
export const MatchHistorySchema = SchemaFactory.createForClass(MatchHistory);
