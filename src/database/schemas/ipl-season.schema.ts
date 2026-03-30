import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'ipl_seasons', versionKey: false, timestamps: true })
export class IplSeason {
  @Prop({ required: true, unique: true, index: true })
  year!: number;

  @Prop()
  winner?: string;

  @Prop()
  runnerUp?: string;

  @Prop()
  lastUpdated?: Date;
}

export type IplSeasonDocument = HydratedDocument<IplSeason>;
export const IplSeasonSchema = SchemaFactory.createForClass(IplSeason);
