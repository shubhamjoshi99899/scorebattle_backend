import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ _id: false, versionKey: false })
export class BattingEntry {
  @Prop({ required: true })
  player!: string;

  @Prop({ required: true })
  runs!: number;

  @Prop({ required: true })
  balls!: number;

  @Prop({ required: true })
  fours!: number;

  @Prop({ required: true })
  sixes!: number;
}

export const BattingEntrySchema = SchemaFactory.createForClass(BattingEntry);

@Schema({ _id: false, versionKey: false })
export class BowlingEntry {
  @Prop({ required: true })
  player!: string;

  @Prop({ required: true })
  overs!: number;

  @Prop({ required: true })
  runs!: number;

  @Prop({ required: true })
  wickets!: number;
}

export const BowlingEntrySchema = SchemaFactory.createForClass(BowlingEntry);

@Schema({ collection: 'scorecards', versionKey: false })
export class Scorecard {
  @Prop({ required: true })
  matchId!: string;

  @Prop({ type: [BattingEntrySchema], default: [] })
  batting!: BattingEntry[];

  @Prop({ type: [BowlingEntrySchema], default: [] })
  bowling!: BowlingEntry[];

  @Prop({ required: true })
  updatedAt!: Date;
}

export type ScorecardDocument = HydratedDocument<Scorecard>;
export const ScorecardSchema = SchemaFactory.createForClass(Scorecard);
