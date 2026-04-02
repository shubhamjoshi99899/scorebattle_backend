import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Match, MatchDocument } from '../../database/schemas/match.schema';
import { PrimaryApiProvider } from '../ingestion/services/primary-api.provider';
import { IplScraperService } from '../ipl-scraper/ipl-scraper.service';
import { LiveScoreService } from '../live-score/live-score.service';
import { ScorecardService } from '../scorecard/scorecard.service';
import {
  CurrentMatchResponse,
  FrontendFixturesResponse,
  FrontendHomeResponse,
  FrontendResultsResponse,
  MatchSummaryResponse,
  TeamProfileResponse,
} from './interfaces/frontend-response.interface';
import { MatchesGroupedResponse } from './interfaces/matches-grouped-response.interface';

@Injectable()
export class MatchesService {
  constructor(
    @InjectModel(Match.name)
    private readonly matchModel: Model<MatchDocument>,
    private readonly primaryApiProvider: PrimaryApiProvider,
    private readonly iplScraperService: IplScraperService,
    private readonly liveScoreService: LiveScoreService,
    private readonly scorecardService: ScorecardService,
  ) {}

  async findAll(status?: string, view?: string): Promise<Match[] | MatchesGroupedResponse> {
    await this.ensureIplMatchesSeeded();

    const filter: { status?: string; seriesId: string } = {
      seriesId: this.primaryApiProvider.getConfiguredSeriesId(),
    };
    const normalizedStatus = this.normalizeStatus(status);

    if (normalizedStatus) {
      filter.status = normalizedStatus;
    }

    const matches = await this.matchModel.find(filter).lean().exec();
    const sortedMatches = this.sortMatches(matches);

    if (view?.trim().toLowerCase() === 'grouped') {
      return this.groupMatches(sortedMatches);
    }

    return sortedMatches;
  }

  async findByMatchId(matchId: string): Promise<Match | null> {
    await this.ensureIplMatchesSeeded();
    return this.matchModel
      .findOne({ matchId, seriesId: this.primaryApiProvider.getConfiguredSeriesId() })
      .lean()
      .exec();
  }

  async getHomeData(): Promise<FrontendHomeResponse> {
    const currentSeasonYear = new Date().getFullYear();
    const [grouped, pointsTable, history] = await Promise.all([
      this.getGroupedMatches(),
      this.iplScraperService.getPointsTable(currentSeasonYear).catch(() => []),
      this.primaryApiProvider.fetchMatchHistory().catch(() => []),
    ]);

    return {
      ...grouped,
      topTeams: pointsTable.slice(0, 4),
      featuredResults: Array.isArray(history) ? history.slice(0, 5) : [],
    };
  }

  async getFixturesData(): Promise<FrontendFixturesResponse> {
    const grouped = await this.getGroupedMatches();
    return {
      live: grouped.live,
      today: grouped.today,
      tomorrow: grouped.tomorrow,
      upcomingByDate: grouped.upcomingByDate,
    };
  }

  async getResultsData(): Promise<FrontendResultsResponse> {
    const grouped = await this.getGroupedMatches();
    return {
      completedByDate: grouped.completedByDate,
    };
  }

  async getTeamProfile(slug: string): Promise<TeamProfileResponse | null> {
    await this.ensureIplMatchesSeeded();

    const currentSeasonYear = new Date().getFullYear();
    const teamRows = await this.iplScraperService.getTeamMasterData(currentSeasonYear, {
      teamSlug: slug,
      include: 'team,pointsTable,squad,playoffs,counts',
    });
    const teamRow = teamRows[0];
    if (!teamRow?.team) {
      return null;
    }

    const allMatches = this.sortMatches(
      await this.matchModel.find({ seriesId: this.primaryApiProvider.getConfiguredSeriesId() }).lean().exec(),
    );
    const teamMatches = allMatches.filter(
      (match) => match.teamA.id === slug || match.teamB.id === slug,
    );

    return {
      seasonYear: currentSeasonYear,
      team: teamRow.team,
      pointsTable: teamRow.pointsTable,
      squad: teamRow.squad,
      playoffMatches: teamRow.playoffMatches,
      squadCount: teamRow.squadCount,
      indianPlayersCount: teamRow.indianPlayersCount,
      overseasPlayersCount: teamRow.overseasPlayersCount,
      recentMatches: teamMatches.filter((match) => match.status?.toUpperCase() === 'COMPLETED').slice(0, 5),
      upcomingMatches: teamMatches.filter((match) => match.status?.toUpperCase() !== 'COMPLETED').slice(0, 5),
      completedMatches: teamMatches.filter((match) => match.status?.toUpperCase() === 'COMPLETED'),
    };
  }

  async getMatchSummary(matchId: string): Promise<MatchSummaryResponse | null> {
    const match = await this.findByMatchId(matchId);
    if (!match) {
      return null;
    }

    const [liveScore, resolvedScore, scorecard, history] = await Promise.all([
      this.liveScoreService.getLiveScore(matchId).catch(() => null),
      this.primaryApiProvider.fetchScoreByMatchId(matchId).catch(() => null),
      this.scorecardService.findByMatchId(matchId).catch(() => null),
      match.status?.toUpperCase() === 'COMPLETED'
        ? this.primaryApiProvider.fetchMatchHistory(matchId).catch(() => null)
        : Promise.resolve(null),
    ]);

    return {
      match,
      liveScore,
      resolvedScore,
      scorecard,
      history,
      isLive: match.status?.toUpperCase() === 'LIVE',
      isCompleted: match.status?.toUpperCase() === 'COMPLETED',
      isStale: this.isLiveScoreStale(liveScore),
      lastUpdated: this.getLastUpdatedIso(liveScore, scorecard),
    };
  }

  async getCurrentMatch(): Promise<CurrentMatchResponse> {
    const grouped = await this.getGroupedMatches();

    const liveMatch = grouped.live[0];
    if (liveMatch) {
      return {
        type: 'live',
        summary: await this.getMatchSummary(liveMatch.matchId),
      };
    }

    const upcomingMatch = grouped.today[0] ?? grouped.tomorrow[0] ?? grouped.upcomingByDate[0]?.matches[0] ?? null;
    if (upcomingMatch) {
      return {
        type: 'upcoming',
        summary: await this.getMatchSummary(upcomingMatch.matchId),
      };
    }

    return {
      type: 'none',
      summary: null,
    };
  }

  async getResolvedMatchScore(matchId: string): Promise<unknown> {
    await this.ensureIplMatchesSeeded();
    return this.primaryApiProvider.fetchScoreByMatchId(matchId);
  }

  async getGroupedMatches(): Promise<MatchesGroupedResponse> {
    const matches = await this.findAll(undefined, 'grouped');
    return matches as MatchesGroupedResponse;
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

  private sortMatches(matches: Match[]): Match[] {
    return [...matches].sort((left, right) => {
      const leftBucket = this.bucketRank(left);
      const rightBucket = this.bucketRank(right);
      if (leftBucket !== rightBucket) {
        return leftBucket - rightBucket;
      }

      const leftTime = new Date(left.startTime).getTime();
      const rightTime = new Date(right.startTime).getTime();

      if (leftBucket === 4) {
        return rightTime - leftTime;
      }

      return leftTime - rightTime;
    });
  }

  private groupMatches(matches: Match[]): MatchesGroupedResponse {
    const grouped: MatchesGroupedResponse = {
      live: [],
      today: [],
      tomorrow: [],
      upcomingByDate: [],
      completedByDate: [],
    };

    const upcomingDateMap = new Map<string, Match[]>();
    const completedDateMap = new Map<string, Match[]>();

    for (const match of matches) {
      const bucket = this.bucketRank(match);
      if (bucket === 0) {
        grouped.live.push(match);
        continue;
      }

      if (bucket === 1) {
        grouped.today.push(match);
        continue;
      }

      if (bucket === 2) {
        grouped.tomorrow.push(match);
        continue;
      }

      if (bucket === 3) {
        const key = this.getIstDateKey(match.startTime);
        const rows = upcomingDateMap.get(key) ?? [];
        rows.push(match);
        upcomingDateMap.set(key, rows);
        continue;
      }

      const completedKey = this.getIstDateKey(match.startTime);
      const completedRows = completedDateMap.get(completedKey) ?? [];
      completedRows.push(match);
      completedDateMap.set(completedKey, completedRows);
    }

    grouped.upcomingByDate = Array.from(upcomingDateMap.entries())
      .sort((left, right) => left[0].localeCompare(right[0]))
      .map(([date, rows]) => ({
        date,
        matches: rows.sort((left, right) => new Date(left.startTime).getTime() - new Date(right.startTime).getTime()),
      }));

    grouped.completedByDate = Array.from(completedDateMap.entries())
      .sort((left, right) => right[0].localeCompare(left[0]))
      .map(([date, rows]) => ({
        date,
        matches: rows.sort((left, right) => new Date(right.startTime).getTime() - new Date(left.startTime).getTime()),
      }));

    return grouped;
  }

  private bucketRank(match: Match): number {
    const status = match.status?.toUpperCase();
    if (status === 'LIVE') {
      return 0;
    }

    if (status === 'COMPLETED') {
      return 4;
    }

    const todayKey = this.getIstDateKey(new Date());
    const tomorrowKey = this.getIstDateKey(new Date(Date.now() + 24 * 60 * 60 * 1000));
    const matchDateKey = this.getIstDateKey(match.startTime);

    if (matchDateKey === todayKey) {
      return 1;
    }

    if (matchDateKey === tomorrowKey) {
      return 2;
    }

    return 3;
  }

  private getIstDateKey(value: Date | string): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(value));
  }

  private isLiveScoreStale(liveScore: { updatedAt?: Date | string } | null): boolean {
    if (!liveScore?.updatedAt) {
      return true;
    }

    const updatedAt = new Date(liveScore.updatedAt).getTime();
    if (!Number.isFinite(updatedAt)) {
      return true;
    }

    return Date.now() - updatedAt > 90 * 1000;
  }

  private getLastUpdatedIso(
    liveScore: { updatedAt?: Date | string } | null,
    scorecard: { updatedAt?: Date | string } | null,
  ): string | null {
    const values = [liveScore?.updatedAt, scorecard?.updatedAt]
      .filter((value): value is Date | string => Boolean(value))
      .map((value) => new Date(value))
      .filter((value) => Number.isFinite(value.getTime()))
      .sort((left, right) => right.getTime() - left.getTime());

    return values[0]?.toISOString() ?? null;
  }
}
