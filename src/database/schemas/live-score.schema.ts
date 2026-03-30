import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ _id: false, versionKey: false })
export class LiveInnings {
  @Prop({ required: true })
  battingTeam!: string;

  @Prop({ required: true })
  runs!: number;

  @Prop({ required: true })
  wickets!: number;

  @Prop({ required: true })
  overs!: number;
}

export const LiveInningsSchema = SchemaFactory.createForClass(LiveInnings);

@Schema({ _id: false, versionKey: false })
export class LastEvent {
  @Prop({ required: true })
  type!: string;

  @Prop({ required: true })
  player!: string;
}

export const LastEventSchema = SchemaFactory.createForClass(LastEvent);

@Schema({ collection: 'live_scores', versionKey: false })
export class LiveScore {
  @Prop({ required: true, index: true })
  matchId!: string;

  @Prop({ type: [LiveInningsSchema], default: [] })
  innings!: LiveInnings[];

  @Prop({ required: true })
  summary!: string;

  @Prop({ required: true })
  status!: string;

  @Prop({ type: LastEventSchema, required: true })
  lastEvent!: LastEvent;

  @Prop({ required: true })
  updatedAt!: Date;
}

export type LiveScoreDocument = HydratedDocument<LiveScore>;
export const LiveScoreSchema = SchemaFactory.createForClass(LiveScore);
