import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';

@Schema({ collection: 'current_match_details', versionKey: false })
export class CurrentMatchDetail {
  @Prop({ required: true, unique: true, index: true })
  matchId!: string;

  @Prop({ required: true, index: true })
  seriesId!: string;

  @Prop({ required: true })
  status!: string;

  @Prop({ required: true, default: false, index: true })
  matchStarted!: boolean;

  @Prop({ required: true, default: false, index: true })
  matchEnded!: boolean;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  responsePayload!: Record<string, unknown>;

  @Prop({ required: true })
  cachedAt!: Date;
}

export type CurrentMatchDetailDocument = HydratedDocument<CurrentMatchDetail>;
export const CurrentMatchDetailSchema = SchemaFactory.createForClass(CurrentMatchDetail);
