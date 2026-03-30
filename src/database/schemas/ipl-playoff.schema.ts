import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'ipl_playoffs', versionKey: false, timestamps: true })
export class IplPlayoff {
  @Prop({ required: true, index: true })
  seasonYear!: number;

  @Prop({ required: true })
  matchType!: string;

  @Prop({ required: true })
  team1!: string;

  @Prop({ required: true })
  team2!: string;

  @Prop()
  winner?: string;

  @Prop()
  result?: string;

  @Prop()
  lastUpdated?: Date;
}

export type IplPlayoffDocument = HydratedDocument<IplPlayoff>;
export const IplPlayoffSchema = SchemaFactory.createForClass(IplPlayoff);
IplPlayoffSchema.index({ seasonYear: 1, matchType: 1, team1: 1, team2: 1 }, { unique: true });
