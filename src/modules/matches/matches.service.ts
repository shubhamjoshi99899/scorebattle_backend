import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Match, MatchDocument } from '../../database/schemas/match.schema';
import { PrimaryApiProvider } from '../ingestion/services/primary-api.provider';

@Injectable()
export class MatchesService {
  constructor(
    @InjectModel(Match.name)
    private readonly matchModel: Model<MatchDocument>,
    private readonly primaryApiProvider: PrimaryApiProvider,
  ) {}

  async findAll(status?: string): Promise<Match[]> {
    await this.ensureIplMatchesSeeded();

    const filter: { status?: string; seriesId: string } = {
      seriesId: this.primaryApiProvider.getConfiguredSeriesId(),
    };
    const normalizedStatus = this.normalizeStatus(status);

    if (normalizedStatus) {
      filter.status = normalizedStatus;
    }

    const matches = await this.matchModel.find(filter).lean().exec();
    return matches.sort((left, right) => this.sortRank(left.status) - this.sortRank(right.status));
  }

  async findByMatchId(matchId: string): Promise<Match | null> {
    await this.ensureIplMatchesSeeded();
    return this.matchModel
      .findOne({ matchId, seriesId: this.primaryApiProvider.getConfiguredSeriesId() })
      .lean()
      .exec();
  }

  private async ensureIplMatchesSeeded(): Promise<void> {
    try {
      await this.primaryApiProvider.ensureIplSeriesScheduleSeeded();
    } catch {
      return;
    }
  }

  private normalizeStatus(status?: string): string | undefined {
    if (!status) {
      return undefined;
    }

    const normalized = status.trim().toUpperCase();
    if (normalized === 'UPCOMING') {
      return 'SCHEDULED';
    }

    return normalized;
  }

  private sortRank(status: string): number {
    switch (status?.toUpperCase()) {
      case 'LIVE':
        return 0;
      case 'SCHEDULED':
      case 'UPCOMING':
        return 1;
      case 'COMPLETED':
        return 2;
      default:
        return 3;
    }
  }
}
