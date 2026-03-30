import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'ipl_teams', versionKey: false, timestamps: true, strict: false })
export class IplTeam {
  @Prop({ required: true, unique: true, index: true })
  slug!: string;

  @Prop({ required: true, unique: true, index: true })
  name!: string;

  @Prop()
  shortName?: string;

  @Prop({ required: true })
  logoUrl!: string;

  @Prop()
  sourceUrl?: string;

  @Prop({ type: [Number], default: [] })
  titleYears!: number[];

  @Prop()
  ownerDetails?: string;

  @Prop({ default: Date.now })
  lastUpdated!: Date;
}

export type IplTeamDocument = HydratedDocument<IplTeam>;

export const IplTeamSchema = SchemaFactory.createForClass(IplTeam);
