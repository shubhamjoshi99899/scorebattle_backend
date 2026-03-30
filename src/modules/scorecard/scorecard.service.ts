import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Scorecard, ScorecardDocument } from '../../database/schemas/scorecard.schema';

@Injectable()
export class ScorecardService {
  constructor(
    @InjectModel(Scorecard.name)
    private readonly scorecardModel: Model<ScorecardDocument>,
  ) {}

  async findByMatchId(matchId: string): Promise<Scorecard | null> {
    return this.scorecardModel.findOne({ matchId }).lean().exec();
  }
}
