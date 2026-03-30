import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'ipl_squads', versionKey: false, timestamps: true })
export class IplSquad {
  @Prop({ required: true, index: true })
  seasonYear!: number;

  @Prop({ required: true })
  team!: string;

  @Prop({ required: true })
  playerName!: string;

  @Prop({ required: true })
  role!: string;

  @Prop({ required: true })
  nationality!: string;

  @Prop()
  lastUpdated?: Date;
}

export type IplSquadDocument = HydratedDocument<IplSquad>;
export const IplSquadSchema = SchemaFactory.createForClass(IplSquad);
IplSquadSchema.index({ seasonYear: 1, team: 1, playerName: 1 }, { unique: true });
