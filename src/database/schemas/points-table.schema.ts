import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'points_table', versionKey: false, strict: false })
export class PointsTableEntry {
  @Prop({ index: true })
  seasonYear?: number;

  @Prop()
  team?: string;

  @Prop()
  played?: number;

  @Prop()
  won?: number;

  @Prop()
  lost?: number;

  @Prop()
  noResult?: number;

  @Prop()
  netRunRate?: number;

  @Prop()
  points?: number;

  @Prop()
  position?: number;

  @Prop()
  updatedAt?: Date;
}

export type PointsTableEntryDocument = HydratedDocument<PointsTableEntry>;
export const PointsTableEntrySchema = SchemaFactory.createForClass(PointsTableEntry);
PointsTableEntrySchema.index({ seasonYear: 1, team: 1 }, { unique: true, sparse: true });
