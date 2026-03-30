import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ _id: false, versionKey: false })
export class MatchTeam {
  @Prop({ required: true })
  id!: string;

  @Prop({ required: true })
  name!: string;

  @Prop({ required: true })
  short!: string;
}

export const MatchTeamSchema = SchemaFactory.createForClass(MatchTeam);

@Schema({ collection: 'matches', versionKey: false })
export class Match {
  @Prop({ required: true, unique: true })
  matchId!: string;

  @Prop({ required: true, index: true })
  seriesId!: string;

  @Prop({ required: true })
  series!: string;

  @Prop({ required: true })
  status!: string;

  @Prop({ required: true, default: false, index: true })
  matchStarted!: boolean;

  @Prop({ required: true, default: false, index: true })
  matchEnded!: boolean;

  @Prop({ required: true, default: false, index: true })
  isPublishedToMatchHistory!: boolean;

  @Prop({ required: true })
  startTime!: Date;

  @Prop({ required: true })
  venue!: string;

  @Prop({ type: MatchTeamSchema, required: true })
  teamA!: MatchTeam;

  @Prop({ type: MatchTeamSchema, required: true })
  teamB!: MatchTeam;

  @Prop({ required: true })
  lastUpdated!: Date;
}

export type MatchDocument = HydratedDocument<Match>;
export const MatchSchema = SchemaFactory.createForClass(Match);
