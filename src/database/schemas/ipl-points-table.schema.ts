import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'ipl_points_tables', versionKey: false, timestamps: true })
export class IplPointsTable {
  @Prop({ required: true, index: true })
  seasonYear!: number;

  @Prop({ required: true })
  team!: string;

  @Prop({ required: true })
  matches!: number;

  @Prop({ required: true })
  wins!: number;

  @Prop({ required: true })
  losses!: number;

  @Prop({ required: true, default: 0 })
  noResult!: number;

  @Prop({ required: true })
  points!: number;

  @Prop({ required: true })
  nrr!: number;

  @Prop({ required: true })
  position!: number;

  @Prop()
  lastUpdated?: Date;
}

export type IplPointsTableDocument = HydratedDocument<IplPointsTable>;
export const IplPointsTableSchema = SchemaFactory.createForClass(IplPointsTable);
IplPointsTableSchema.index({ seasonYear: 1, team: 1 }, { unique: true });
