import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import axios, { AxiosInstance } from 'axios';
import { Model } from 'mongoose';
import { MatchStatus } from '../../../common/enums/match-status.enum';
import {
  CurrentMatchDetail,
  CurrentMatchDetailDocument,
} from '../../../database/schemas/current-match-detail.schema';
import {
  DailyMatchTracking,
  DailyMatchTrackingDocument,
} from '../../../database/schemas/daily-match-tracking.schema';
import { LiveScore, LiveScoreDocument } from '../../../database/schemas/live-score.schema';
import { Match, MatchDocument } from '../../../database/schemas/match.schema';
import { MatchHistory, MatchHistoryDocument } from '../../../database/schemas/match-history.schema';
import type {
  IngestionMatchTarget,
  NormalizedLiveMatchPayload,
  NormalizedLiveScoreData,
} from '../interfaces/live-match-data.interface';

@Injectable()
export class PrimaryApiProvider {
  private readonly logger = new Logger(PrimaryApiProvider.name);
  private readonly client: AxiosInstance;
  private readonly apiKey = process.env.CRICKETDATA_API_KEY ?? process.env.API_KEY ?? '';
  private readonly fallbackApiKey =
    process.env.CRICKETDATA_FALLBACK_API_KEY ?? '4b3fa387-b68a-4418-836b-f231802db362';
  private readonly defaultIplSeriesId =
    process.env.CRICKETDATA_IPL_SERIES_ID ?? '87c62aac-bc3c-4738-ab93-19da0690488f';

  constructor(
    @InjectModel(Match.name)
    private readonly matchModel: Model<MatchDocument>,
    @InjectModel(CurrentMatchDetail.name)
    private readonly currentMatchDetailModel: Model<CurrentMatchDetailDocument>,
    @InjectModel(DailyMatchTracking.name)
    private readonly dailyMatchTrackingModel: Model<DailyMatchTrackingDocument>,
    @InjectModel(LiveScore.name)
    private readonly liveScoreModel: Model<LiveScoreDocument>,
    @InjectModel(MatchHistory.name)
    private readonly matchHistoryModel: Model<MatchHistoryDocument>,
  ) {
    this.client = axios.create({
      baseURL: process.env.CRICKETDATA_API_BASE_URL ?? 'https://api.cricapi.com/v1',
      timeout: 3000,
    });
  }

  getConfiguredSeriesId(): string {
    return this.defaultIplSeriesId;
  }

  async fetchMatch(target: IngestionMatchTarget): Promise<NormalizedLiveMatchPayload> {
    const liveScore = await this.getLiveScore(target.matchId);
    return this.buildPayload(target.matchId, liveScore);
  }

  async fetchCurrentMatches(query: Record<string, string | undefined> = {}): Promise<unknown> {
    const allowedMatchIds = await this.getSeriesMatchIds();
    const response = await this.callApi('/currentMatches', query, 'CURRENT_MATCHES');
    return this.filterApiListResponse(response.data, allowedMatchIds);
  }

  async fetchECricScore(query: Record<string, string | undefined> = {}): Promise<unknown> {
    const allowedMatchIds = await this.getSeriesMatchIds();
    const response = await this.callApi('/cricScore', query, 'ECRICSCORE');
    return this.filterApiListResponse(response.data, allowedMatchIds);
  }

  async fetchSeries(query: Record<string, string | undefined> = {}): Promise<unknown> {
    const response = await this.callApi('/series', query, 'SERIES');
    return response.data;
  }

  async fetchMatches(query: Record<string, string | undefined> = {}): Promise<unknown> {
    await this.ensureIplSeriesScheduleSeeded();

    const filter: { seriesId: string; status?: string } = {
      seriesId: this.defaultIplSeriesId,
    };
    const normalizedStatus = this.normalizeRequestedStatus(query.status);
    if (normalizedStatus) {
      filter.status = normalizedStatus;
    }

    return this.matchModel.find(filter).sort({ startTime: 1 }).lean().exec();
  }

  async fetchPlayers(query: Record<string, string | undefined> = {}): Promise<unknown> {
    const response = await this.callApi('/players', query, 'PLAYERS');
    return response.data;
  }

  async fetchSeriesInfo(id: string, query: Record<string, string | undefined> = {}): Promise<unknown> {
    await this.ensureSeriesAccess(id);
    return this.fetchAndPersistSeriesInfo(query);
  }

  async fetchMatchInfo(id: string, query: Record<string, string | undefined> = {}): Promise<unknown> {
    await this.ensureSeriesMatch(id);
    const historyEntry = await this.matchHistoryModel.findOne({ matchId: id }).lean().exec();
    if (historyEntry) {
      return this.normalizeStoredMatchPayload(historyEntry.responsePayload, historyEntry.publishedAt);
    }

    const currentEntry = await this.currentMatchDetailModel.findOne({ matchId: id }).lean().exec();
    if (currentEntry && !this.shouldRefreshCurrentMatchDetail(currentEntry)) {
      return this.normalizeStoredMatchPayload(currentEntry.responsePayload, currentEntry.cachedAt);
    }

    const response = await this.fetchRemoteMatchInfo(id, query);
    return this.persistMatchInfoResponse(response.data);
  }

  async fetchScoreByMatchId(id: string): Promise<unknown> {
    const match = await this.ensureSeriesMatch(id);

    const storedLiveScore = await this.liveScoreModel.findOne({ matchId: id }).lean().exec();
    if (storedLiveScore) {
      return {
        matchId: id,
        source: 'live_scores',
        status: storedLiveScore.status,
        summary: storedLiveScore.summary,
        innings: storedLiveScore.innings,
        updatedAt: new Date(storedLiveScore.updatedAt).toISOString(),
        isStale: Date.now() - new Date(storedLiveScore.updatedAt).getTime() > 90 * 1000,
        matchEnded: false,
      };
    }

    const currentEntry = await this.currentMatchDetailModel.findOne({ matchId: id }).lean().exec();
    if (currentEntry) {
      return this.buildScorePayloadFromStored(
        id,
        'current_match_details',
        currentEntry.responsePayload,
        currentEntry.cachedAt,
        currentEntry.matchEnded,
      );
    }

    const historyEntry = await this.matchHistoryModel.findOne({ matchId: id }).lean().exec();
    if (historyEntry) {
      return this.buildScorePayloadFromStored(
        id,
        'match_history',
        historyEntry.responsePayload,
        historyEntry.publishedAt,
        true,
      );
    }

    if (match.status?.toUpperCase() === MatchStatus.COMPLETED) {
      throw new NotFoundException(`Score for completed match ${id} not found in history`);
    }

    const remote = await this.getLiveScore(id);
    const updatedAt = new Date();
    await this.liveScoreModel
      .updateOne(
        { matchId: id },
        {
          $set: {
            matchId: id,
            innings: remote.innings,
            summary: remote.summary,
            status: remote.status,
            lastEvent: {
              type: 'LIVE_UPDATE',
              player: remote.innings[0]?.battingTeam ?? 'Unknown',
            },
            updatedAt,
          },
        },
        { upsert: true },
      )
      .exec();

    return {
      matchId: id,
      source: 'remote_live_score',
      status: remote.status,
      summary: remote.summary,
      innings: remote.innings,
      updatedAt: updatedAt.toISOString(),
      isStale: false,
      matchEnded: remote.status?.toUpperCase() === MatchStatus.COMPLETED,
    };
  }

  async fetchPlayerInfo(id: string, query: Record<string, string | undefined> = {}): Promise<unknown> {
    const response = await this.callApi('/players_info', { ...query, id }, 'PLAYER_INFO');
    return response.data;
  }

  async getLiveMatches(): Promise<string[]> {
    this.ensureApiKey();
    const allowedMatchIds = new Set(await this.getSeriesMatchIds());

    try {
      const response = await this.getWithRetry('/currentMatches', this.withDefaultParams({}));
      const items = this.extractItems(response.data);
      const liveMatches = items
        .filter((item) => {
          const matchId = this.readMatchId(item);
          return Boolean(matchId && allowedMatchIds.has(matchId) && this.isLiveStatus(this.readStatus(item)));
        })
        .map((item) => this.readMatchId(item))
        .filter((matchId): matchId is string => Boolean(matchId));

      this.logger.log(
        JSON.stringify({
          source: 'CRICKETDATA_API',
          matchId: 'DISCOVERY',
          status: 'SUCCESS',
          count: liveMatches.length,
        }),
      );

      return Array.from(new Set(liveMatches));
    } catch (error) {
      const message = this.getErrorMessage(error);
      this.logger.warn(
        JSON.stringify({
          source: 'CRICKETDATA_API',
          matchId: 'DISCOVERY',
          status: 'FAILED',
          message,
        }),
      );
      throw new Error(message);
    }
  }

  async getIplMatches(): Promise<Match[]> {
    this.ensureApiKey();

    try {
      await this.ensureIplSeriesScheduleSeeded();
      const matches = await this.matchModel
        .find({ seriesId: this.defaultIplSeriesId })
        .sort({ startTime: 1 })
        .lean()
        .exec();

      this.logger.log(
        JSON.stringify({
          source: 'CRICKETDATA_API',
          matchId: 'IPL_MATCH_LIST',
          status: 'SUCCESS',
          count: matches.length,
        }),
      );

      return matches;
    } catch (error) {
      const message = this.getErrorMessage(error);
      this.logger.warn(
        JSON.stringify({
          source: 'CRICKETDATA_API',
          matchId: 'IPL_MATCH_LIST',
          status: 'FAILED',
          message,
        }),
      );
      throw new Error(message);
    }
  }

  async getLiveScore(matchId: string): Promise<NormalizedLiveScoreData> {
    this.ensureApiKey();
    console.log(`[CRICKETDATA_API] Fetching live score for ${matchId}`);

    try {
      const response = await this.getWithRetry('/liveScore', this.withDefaultParams({ id: matchId }));
      const normalized = this.normalizeScoreResponse(response.data);

      this.logger.log(
        JSON.stringify({
          source: 'CRICKETDATA_API',
          matchId,
          status: 'SUCCESS',
        }),
      );

      return normalized;
    } catch (error) {
      const message = this.getErrorMessage(error);
      this.logger.warn(
        JSON.stringify({
          source: 'CRICKETDATA_API',
          matchId,
          status: 'FAILED',
          message,
        }),
      );
      throw new Error(message);
    }
  }

  private buildPayload(matchId: string, liveScore: NormalizedLiveScoreData): NormalizedLiveMatchPayload {
    const now = new Date().toISOString();
    const teams = this.extractTeamsFromInnings(liveScore.innings);

    return {
      match: {
        matchId,
        series: 'Indian Premier League',
        status: liveScore.status || MatchStatus.LIVE,
        startTime: now,
        venue: 'Unknown Venue',
        teamA: {
          id: this.toTeamId(teams[0] ?? 'Team A'),
          name: teams[0] ?? 'Team A',
          short: this.toTeamShort(teams[0] ?? 'Team A'),
        },
        teamB: {
          id: this.toTeamId(teams[1] ?? 'Team B'),
          name: teams[1] ?? 'Team B',
          short: this.toTeamShort(teams[1] ?? 'Team B'),
        },
        lastUpdated: now,
      },
      liveScore: {
        matchId,
        innings: liveScore.innings,
        summary: liveScore.summary,
        status: liveScore.status || MatchStatus.LIVE,
        lastEvent: {
          type: 'LIVE_UPDATE',
          player: liveScore.innings[0]?.battingTeam ?? 'Unknown',
        },
        updatedAt: now,
      },
      scorecard: {
        matchId,
        batting: [],
        bowling: [],
        updatedAt: now,
      },
    };
  }

  async ensureIplSeriesScheduleSeeded(): Promise<Match[]> {
    const existingMatches = await this.matchModel
      .find({ seriesId: this.defaultIplSeriesId })
      .sort({ startTime: 1 })
      .lean()
      .exec();
    if (existingMatches.length) {
      return existingMatches;
    }

    const fetchedMatches = await this.getIplMatchesFromConfiguredSeries();
    if (!fetchedMatches.length) {
      return [];
    }

    await this.matchModel.bulkWrite(
      fetchedMatches.map((match) => ({
        updateOne: {
          filter: { matchId: match.matchId },
          update: { $set: match },
          upsert: true,
        },
      })),
      { ordered: false },
    );

    return this.matchModel
      .find({ seriesId: this.defaultIplSeriesId })
      .sort({ startTime: 1 })
      .lean()
      .exec();
  }

  async refreshCurrentMatchDetails(): Promise<void> {
    await this.ensureIplSeriesScheduleSeeded();

    const lowerBound = new Date(Date.now() - 36 * 60 * 60 * 1000);
    const matches = await this.matchModel
      .find({
        seriesId: this.defaultIplSeriesId,
        matchEnded: { $ne: true },
        startTime: { $gte: lowerBound, $lte: new Date() },
      })
      .lean()
      .exec();

    for (const match of matches) {
      try {
        const response = await this.fetchRemoteMatchInfo(match.matchId);
        await this.persistMatchInfoResponse(response.data);
      } catch (error) {
        const message = this.getErrorMessage(error);
        this.logger.warn(`Current match detail refresh failed for ${match.matchId}: ${message}`);
      }
    }
  }

  async syncSeriesScheduleFromApi(): Promise<void> {
    await this.fetchAndPersistSeriesInfo();
  }

  async prepareTodayMatchTracking(referenceDate = new Date()): Promise<DailyMatchTracking[]> {
    await this.ensureIplSeriesScheduleSeeded();

    const todayKey = this.toIstDateKey(referenceDate);
    const dayStart = this.fromIstDateKey(todayKey);
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
    const matches = await this.matchModel
      .find({
        seriesId: this.defaultIplSeriesId,
        startTime: { $gte: dayStart, $lt: dayEnd },
      })
      .sort({ startTime: 1 })
      .lean()
      .exec();

    if (!matches.length) {
      return [];
    }

    await this.dailyMatchTrackingModel.bulkWrite(
      matches.map((match) => ({
        updateOne: {
          filter: { matchId: match.matchId },
          update: {
            $set: {
              date: todayKey,
              seriesId: match.seriesId,
              matchId: match.matchId,
              startTime: match.startTime,
              state: this.toTrackingState(match.status, match.matchEnded),
              lastKnownStatus: match.status,
              pollingEnabled: !match.matchEnded,
              updatedAt: new Date(),
            },
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );

    return this.fetchDailyMatchTracking(referenceDate);
  }

  async refreshTodayTrackedMatchStates(referenceDate = new Date()): Promise<DailyMatchTracking[]> {
    await this.prepareTodayMatchTracking(referenceDate);

    const todayKey = this.toIstDateKey(referenceDate);
    const trackedMatches = await this.dailyMatchTrackingModel
      .find({
        date: todayKey,
        seriesId: this.defaultIplSeriesId,
        pollingEnabled: true,
        state: { $ne: MatchStatus.COMPLETED },
      })
      .sort({ startTime: 1 })
      .lean()
      .exec();

    for (const trackedMatch of trackedMatches) {
      try {
        const response = await this.fetchRemoteMatchInfo(trackedMatch.matchId);
        const persisted = await this.persistMatchInfoResponse(response.data);
        const payload = this.extractPayloadData(persisted ?? response.data) ?? {};
        const matchEnded = this.readBoolean(payload.matchEnded) ?? false;
        const status = this.mapMatchStatus(payload);

        await this.dailyMatchTrackingModel.updateOne(
          { matchId: trackedMatch.matchId },
          {
            $set: {
              state: this.toTrackingState(status, matchEnded),
              lastKnownStatus: status,
              lastMatchInfoFetchedAt: new Date(),
              lastMatchInfoError: null,
              lastMatchInfoErrorAt: null,
              pollingEnabled: !matchEnded,
              updatedAt: new Date(),
            },
            $setOnInsert: {
              consecutiveMatchInfoFailures: 0,
            },
            $inc: {
              consecutiveMatchInfoFailures: trackedMatch.consecutiveMatchInfoFailures ? -trackedMatch.consecutiveMatchInfoFailures : 0,
            },
          },
        );
      } catch (error) {
        const message = this.getErrorMessage(error);
        this.logger.warn(`Tracked match state refresh failed for ${trackedMatch.matchId}: ${message}`);
        await this.dailyMatchTrackingModel.updateOne(
          { matchId: trackedMatch.matchId },
          {
            $set: {
              lastMatchInfoError: message,
              lastMatchInfoErrorAt: new Date(),
              updatedAt: new Date(),
            },
            $inc: {
              consecutiveMatchInfoFailures: 1,
            },
          },
        );
      }
    }

    return this.fetchDailyMatchTracking(referenceDate);
  }

  async getTrackedLiveMatches(referenceDate = new Date()): Promise<DailyMatchTracking[]> {
    return this.dailyMatchTrackingModel
      .find({
        date: this.toIstDateKey(referenceDate),
        seriesId: this.defaultIplSeriesId,
        pollingEnabled: true,
        state: MatchStatus.LIVE,
      })
      .sort({ startTime: 1 })
      .lean()
      .exec();
  }

  async markTrackedLiveScoreFetch(matchId: string, changed: boolean): Promise<void> {
    const updatedAt = new Date();
    await this.dailyMatchTrackingModel.updateOne(
      { matchId },
      {
        $set: {
          lastLiveScoreFetchedAt: updatedAt,
          lastLiveScoreError: null,
          lastLiveScoreErrorAt: null,
          updatedAt,
          ...(changed ? { lastLiveScoreChangedAt: updatedAt } : {}),
        },
        $setOnInsert: {
          consecutiveLiveScoreFailures: 0,
        },
      },
    );
    await this.dailyMatchTrackingModel.updateOne(
      { matchId },
      {
        $set: {
          consecutiveLiveScoreFailures: 0,
        },
      },
    );
  }

  async markTrackedLiveScoreFailure(matchId: string, message: string): Promise<void> {
    await this.dailyMatchTrackingModel.updateOne(
      { matchId },
      {
        $set: {
          lastLiveScoreError: message,
          lastLiveScoreErrorAt: new Date(),
          updatedAt: new Date(),
        },
        $inc: {
          consecutiveLiveScoreFailures: 1,
        },
      },
    );
  }

  async fetchDailyMatchTracking(referenceDate = new Date()): Promise<DailyMatchTracking[]> {
    return this.dailyMatchTrackingModel
      .find({
        date: this.toIstDateKey(referenceDate),
        seriesId: this.defaultIplSeriesId,
      })
      .sort({ startTime: 1 })
      .lean()
      .exec();
  }

  async fetchMatchHistory(matchId?: string): Promise<unknown> {
    if (matchId) {
      const historyEntry = await this.matchHistoryModel.findOne({ matchId }).lean().exec();
      if (!historyEntry) {
        throw new NotFoundException(`Match history for ${matchId} not found`);
      }

      return this.normalizeStoredMatchPayload(historyEntry.responsePayload, historyEntry.publishedAt);
    }

    return this.matchHistoryModel
      .find({ seriesId: this.defaultIplSeriesId })
      .sort({ publishedAt: -1, matchId: 1 })
      .lean()
      .exec()
      .then((entries) =>
        entries.map((entry) => this.normalizeStoredMatchPayload(entry.responsePayload, entry.publishedAt)),
      );
  }

  async publishCompletedMatchesToHistory(): Promise<void> {
    await this.ensureIplSeriesScheduleSeeded();

    const endedMatches = await this.matchModel
      .find({
        seriesId: this.defaultIplSeriesId,
        matchEnded: true,
        isPublishedToMatchHistory: { $ne: true },
      })
      .lean()
      .exec();

    for (const match of endedMatches) {
      try {
        const currentEntry = await this.currentMatchDetailModel.findOne({ matchId: match.matchId }).lean().exec();
        if (currentEntry?.matchEnded) {
          await this.persistHistoryEntry(match.matchId, currentEntry.responsePayload);
          continue;
        }

        const response = await this.fetchRemoteMatchInfo(match.matchId);
        await this.persistMatchInfoResponse(response.data);
      } catch (error) {
        const message = this.getErrorMessage(error);
        this.logger.warn(`Match history publish failed for ${match.matchId}: ${message}`);
      }
    }
  }

  private normalizeScoreResponse(payload: unknown): NormalizedLiveScoreData {
    const root = this.extractPayloadData(payload);
    const inningsSource =
      this.readArray(root?.score) ??
      this.readArray(root?.scorecard) ??
      this.readArray(root?.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>).score : null) ??
      [];
    const innings = inningsSource
      .map((entry) => this.mapInningsEntry(entry))
      .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
    const status = this.mapStatus(this.readStatus(root) ?? MatchStatus.LIVE);
    const summary =
      this.readString(root?.status) ??
      this.readString(root?.summary) ??
      innings.map((entry) => `${entry.battingTeam} ${entry.runs}/${entry.wickets} (${entry.overs})`).join(' | ');

    if (!innings.length) {
      throw new Error('CRICKETDATA_API returned invalid live score payload');
    }

    return {
      innings,
      summary: summary || 'Live score unavailable',
      status,
    };
  }

  private buildScorePayloadFromStored(
    matchId: string,
    source: 'current_match_details' | 'match_history',
    payload: Record<string, unknown>,
    updatedAt: Date,
    matchEnded: boolean,
  ): Record<string, unknown> {
    const innings = (this.readArray(payload.score) ?? [])
      .map((entry) => this.mapInningsEntry(entry))
      .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

    return {
      matchId,
      source,
      status: this.readString(payload.status) ?? (matchEnded ? MatchStatus.COMPLETED : MatchStatus.LIVE),
      summary: this.readString(payload.status) ?? 'Score unavailable',
      innings,
      updatedAt: new Date(updatedAt).toISOString(),
      isStale: !matchEnded && Date.now() - new Date(updatedAt).getTime() > 90 * 1000,
      matchEnded,
    };
  }

  private extractPayloadData(payload: unknown): Record<string, unknown> | null {
    if (!payload || typeof payload !== 'object') {
      return null;
    }

    const root = payload as Record<string, unknown>;
    if (root.data && typeof root.data === 'object' && !Array.isArray(root.data)) {
      return root.data as Record<string, unknown>;
    }

    return root;
  }

  private extractItems(payload: unknown): Record<string, unknown>[] {
    const root = this.extractPayloadData(payload);
    const data = this.readArray(root?.data) ?? this.readArray(root?.matches) ?? [];

    return data.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');
  }

  private async fetchAndPersistSeriesInfo(
    query: Record<string, string | undefined> = {},
  ): Promise<unknown> {
    const response = await this.callApi(
      '/series_info',
      { ...query, id: this.defaultIplSeriesId },
      'SERIES_INFO',
    );
    await this.persistSeriesInfoResponse(response.data);
    return response.data;
  }

  private async fetchRemoteMatchInfo(
    id: string,
    query: Record<string, string | undefined> = {},
  ) {
    return this.callApi('/match_info', { ...query, id }, 'MATCH_INFO');
  }

  private async persistSeriesInfoResponse(payload: unknown): Promise<void> {
    const root = this.extractPayloadData(payload);
    const seriesName = this.readString(root?.name) ?? 'Indian Premier League';
    const matchItems =
      this.readArray(root?.matchList) ??
      this.readArray(root?.matches) ??
      this.readArray(root?.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>).matchList : null) ??
      [];

    const matches = matchItems
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) =>
        this.mapMatchMetadata({
          ...item,
          seriesId: this.defaultIplSeriesId,
          series: seriesName,
        }),
      )
      .filter((item): item is Match => Boolean(item));

    if (!matches.length) {
      return;
    }

    await this.matchModel.bulkWrite(
      matches.map((match) => ({
        updateOne: {
          filter: { matchId: match.matchId },
          update: {
            $set: {
              matchId: match.matchId,
              seriesId: match.seriesId,
              series: match.series,
              status: match.status,
              matchStarted: match.matchStarted,
              matchEnded: match.matchEnded,
              startTime: match.startTime,
              venue: match.venue,
              teamA: match.teamA,
              teamB: match.teamB,
              lastUpdated: match.lastUpdated,
            },
            $setOnInsert: {
              isPublishedToMatchHistory: false,
            },
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  }

  private async getSeriesMatchIds(): Promise<string[]> {
    const matches = await this.ensureIplSeriesScheduleSeeded();
    return matches.map((match) => match.matchId);
  }

  private filterApiListResponse(payload: unknown, allowedMatchIds: string[]): unknown {
    const allowedMatchIdSet = new Set(allowedMatchIds);
    const root = this.extractPayloadData(payload);
    const originalItems =
      this.readArray(root?.data) ??
      this.readArray(root?.matches) ??
      [];
    const filteredItems = originalItems.filter((item) => {
      if (!item || typeof item !== 'object') {
        return false;
      }

      const matchId = this.readMatchId(item as Record<string, unknown>);
      return Boolean(matchId && allowedMatchIdSet.has(matchId));
    });

    if (!payload || typeof payload !== 'object') {
      return filteredItems;
    }

    const output = { ...(payload as Record<string, unknown>) };
    if (Array.isArray(output.data)) {
      output.data = filteredItems;
    } else if (Array.isArray(output.matches)) {
      output.matches = filteredItems;
    } else {
      output.data = filteredItems;
    }

    return output;
  }

  private async getIplMatchesFromSeries(): Promise<Match[]> {
    const seriesResponse = await this.callApi('/series', { offset: '0', search: 'Indian Premier League' }, 'SERIES');
    const seriesItems = this.extractItems(seriesResponse.data);
    const iplSeries = seriesItems.find((item) => this.isIplMatch(item));

    if (!iplSeries) {
      return [];
    }

    const seriesId =
      this.readString(iplSeries.id) ??
      this.readString(iplSeries.seriesId) ??
      this.readString(iplSeries.series_id);
    if (!seriesId) {
      return [];
    }

    const seriesInfoResponse = await this.callApi('/series_info', { id: seriesId, offset: '0' }, 'SERIES_INFO');
    const root = this.extractPayloadData(seriesInfoResponse.data);
    const matchItems =
      this.readArray(root?.matchList) ??
      this.readArray(root?.matches) ??
      this.readArray(root?.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>).matchList : null) ??
      [];

    return matchItems
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) =>
        this.mapMatchMetadata({
          ...item,
          series: this.readString(root?.name) ?? this.readString(iplSeries.name) ?? 'Indian Premier League',
        }),
      )
      .filter((item): item is Match => Boolean(item));
  }

  private async getIplMatchesFromConfiguredSeries(): Promise<Match[]> {
    if (!this.defaultIplSeriesId) {
      return [];
    }

    const seriesInfoResponse = await this.callApi(
      '/series_info',
      { id: this.defaultIplSeriesId, offset: '0' },
      'IPL_SERIES_INFO',
    );
    const root = this.extractPayloadData(seriesInfoResponse.data);
    const seriesName = this.readString(root?.name) ?? 'Indian Premier League';
    const matchItems =
      this.readArray(root?.matchList) ??
      this.readArray(root?.matches) ??
      this.readArray(root?.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>).matchList : null) ??
      [];

    return matchItems
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) =>
        this.mapMatchMetadata({
          ...item,
          seriesId: this.defaultIplSeriesId,
          series: seriesName,
        }),
      )
      .filter((item): item is Match => Boolean(item));
  }

  private mapMatchMetadata(item: Record<string, unknown>): Match | null {
    const matchId = this.readMatchId(item);
    const teamInfo = this.readArray(item.teamInfo)?.filter(
      (value): value is Record<string, unknown> => Boolean(value) && typeof value === 'object',
    );
    const teamsFromInfo = (teamInfo ?? []).map((team) => ({
      id: this.toTeamId(this.readString(team.name) ?? this.readString(team.shortname) ?? 'Unknown Team'),
      name: this.readString(team.name) ?? 'Unknown Team',
      short: this.readString(team.shortname) ?? this.toTeamShort(this.readString(team.name) ?? 'Unknown Team'),
    }));
    const teamNames = this.readArray(item.teams)
      ?.map((team) => this.readString(team))
      .filter((team): team is string => Boolean(team)) ?? [];
    const teamA =
      teamsFromInfo[0] ??
      (teamNames[0]
        ? {
            id: this.toTeamId(teamNames[0]),
            name: teamNames[0],
            short: this.toTeamShort(teamNames[0]),
          }
        : null);
    const teamB =
      teamsFromInfo[1] ??
      (teamNames[1]
        ? {
            id: this.toTeamId(teamNames[1]),
            name: teamNames[1],
            short: this.toTeamShort(teamNames[1]),
          }
        : null);

    if (!matchId || !teamA || !teamB) {
      return null;
    }

    const series =
      this.readString(item.seriesId) ??
      this.readString(item.series_id) ??
      this.defaultIplSeriesId;
    const seriesName =
      this.readString(item.series) ??
      this.readString(item.seriesName) ??
      this.extractSeriesNameFromText(this.readString(item.name)) ??
      'Indian Premier League';
    const matchStarted = this.readBoolean(item.matchStarted) ?? false;
    const matchEnded = this.readBoolean(item.matchEnded) ?? false;
    const status = this.mapMatchStatus(item);
    const startTime = this.toDate(
      this.readString(item.dateTimeGMT) ?? this.readString(item.dateTime) ?? this.readString(item.date),
    );

    return {
      matchId,
      seriesId: series,
      series: seriesName,
      status,
      matchStarted,
      matchEnded,
      isPublishedToMatchHistory: false,
      startTime,
      venue: this.readString(item.venue) ?? 'Unknown Venue',
      teamA,
      teamB,
      lastUpdated: new Date(),
    };
  }

  private mapInningsEntry(entry: unknown) {
    if (!entry || typeof entry !== 'object') {
      return null;
    }

    const record = entry as Record<string, unknown>;
    const battingTeam =
      this.readString(record.battingTeam) ??
      this.readString(record.inning)?.replace(/\s+innings?$/i, '').trim() ??
      this.readString(record.team) ??
      'Unknown Team';
    const runs = this.toNumber(record.runs ?? record.r);
    const wickets = this.toNumber(record.wickets ?? record.w);
    const overs = this.toNumber(record.overs ?? record.o);

    if (runs === null && wickets === null && overs === null) {
      const parsed = this.parseScoreText(this.readString(record.score));
      if (!parsed) {
        return null;
      }

      return {
        battingTeam,
        runs: parsed.runs,
        wickets: parsed.wickets,
        overs: parsed.overs,
      };
    }

    return {
      battingTeam,
      runs: runs ?? 0,
      wickets: wickets ?? 0,
      overs: overs ?? 0,
    };
  }

  private async ensureSeriesMatch(matchId: string): Promise<MatchDocument> {
    await this.ensureIplSeriesScheduleSeeded();
    const match = await this.matchModel.findOne({ matchId, seriesId: this.defaultIplSeriesId }).exec();
    if (!match) {
      throw new NotFoundException(`Match ${matchId} does not belong to the configured IPL series`);
    }

    return match;
  }

  private shouldRefreshCurrentMatchDetail(currentEntry: CurrentMatchDetail): boolean {
    const ageInMs = Date.now() - new Date(currentEntry.cachedAt).getTime();
    const ttlInMs = currentEntry.matchStarted ? 60 * 1000 : 30 * 60 * 1000;
    return ageInMs > ttlInMs;
  }

  private async persistMatchInfoResponse(payload: unknown): Promise<Record<string, unknown> | null> {
    const matchData = this.extractPayloadData(payload);
    const matchId = matchData ? this.readMatchId(matchData) : null;
    if (!matchData || !matchId) {
      return null;
    }

    const seriesId =
      this.readString(matchData.series_id) ??
      this.readString(matchData.seriesId) ??
      this.defaultIplSeriesId;
    const matchStarted = this.readBoolean(matchData.matchStarted) ?? false;
    const matchEnded = this.readBoolean(matchData.matchEnded) ?? false;
    const cachedAt = new Date();
    const sanitizedPayload = this.sanitizeMatchInfoPayload(matchData, cachedAt);

    await this.matchModel.updateOne(
      { matchId },
      {
        $set: {
          seriesId,
          series:
            this.extractSeriesNameFromText(this.readString(matchData.name)) ??
            'Indian Premier League',
          status: this.mapMatchStatus(matchData),
          matchStarted,
          matchEnded,
          isPublishedToMatchHistory: matchEnded,
          venue: this.readString(matchData.venue) ?? 'Unknown Venue',
          startTime: this.toDate(
            this.readString(matchData.dateTimeGMT) ??
              this.readString(matchData.dateTime) ??
              this.readString(matchData.date),
          ),
          lastUpdated: cachedAt,
        },
      },
      { upsert: false },
    );

    if (matchEnded) {
      await this.persistHistoryEntry(matchId, sanitizedPayload);
      return sanitizedPayload;
    }

    await this.currentMatchDetailModel.updateOne(
      { matchId },
      {
        $set: {
          matchId,
          seriesId,
          status: this.readStatus(matchData) ?? '',
          matchStarted,
          matchEnded,
          responsePayload: sanitizedPayload,
          cachedAt,
        },
      },
      { upsert: true },
    );

    return sanitizedPayload;
  }

  private async persistHistoryEntry(matchId: string, payload: Record<string, unknown>): Promise<void> {
    const seriesId =
      this.readString(payload.series_id) ??
      this.readString(payload.seriesId) ??
      this.defaultIplSeriesId;
    if (!Object.keys(payload).length) {
      return;
    }

    const publishedAt = new Date();
    const historyPayload = {
      ...payload,
      publishedAt: publishedAt.toISOString(),
      publishedAtIst: this.toIstDateTime(publishedAt),
    };

    await this.matchHistoryModel.updateOne(
      { matchId },
      {
        $set: {
          matchId,
          seriesId,
          status: this.readString(payload.status) ?? '',
          matchEnded: true,
          responsePayload: historyPayload,
          publishedAt,
        },
      },
      { upsert: true },
    );

    await this.currentMatchDetailModel.deleteOne({ matchId }).exec();
    await this.matchModel.updateOne(
      { matchId },
      {
        $set: {
          status: MatchStatus.COMPLETED,
          matchStarted: true,
          matchEnded: true,
          isPublishedToMatchHistory: true,
          lastUpdated: publishedAt,
        },
      },
    );
    await this.dailyMatchTrackingModel.updateOne(
      { matchId },
      {
        $set: {
          state: MatchStatus.COMPLETED,
          lastKnownStatus: MatchStatus.COMPLETED,
          lastMatchInfoError: null,
          lastLiveScoreError: null,
          pollingEnabled: false,
          updatedAt: publishedAt,
        },
      },
    );
  }

  async retryTrackedMatch(matchId: string): Promise<DailyMatchTracking | null> {
    await this.ensureSeriesMatch(matchId);
    await this.prepareTodayMatchTracking();

    try {
      const response = await this.fetchRemoteMatchInfo(matchId);
      const persisted = await this.persistMatchInfoResponse(response.data);
      const payload = this.extractPayloadData(persisted ?? response.data) ?? {};
      const matchEnded = this.readBoolean(payload.matchEnded) ?? false;
      const status = this.mapMatchStatus(payload);

      await this.dailyMatchTrackingModel.updateOne(
        { matchId },
        {
          $set: {
            state: this.toTrackingState(status, matchEnded),
            lastKnownStatus: status,
            lastMatchInfoFetchedAt: new Date(),
            lastMatchInfoError: null,
            lastMatchInfoErrorAt: null,
            consecutiveMatchInfoFailures: 0,
            pollingEnabled: !matchEnded,
            updatedAt: new Date(),
          },
        },
        { upsert: true },
      );
    } catch (error) {
      const message = this.getErrorMessage(error);
      await this.dailyMatchTrackingModel.updateOne(
        { matchId },
        {
          $set: {
            lastMatchInfoError: message,
            lastMatchInfoErrorAt: new Date(),
            updatedAt: new Date(),
          },
          $inc: {
            consecutiveMatchInfoFailures: 1,
          },
        },
        { upsert: true },
      );
      throw error;
    }

    return this.dailyMatchTrackingModel.findOne({ matchId }).lean().exec();
  }

  private async ensureSeriesAccess(seriesId: string): Promise<void> {
    if (seriesId !== this.defaultIplSeriesId) {
      throw new NotFoundException(`Series ${seriesId} is not the configured IPL series`);
    }

    await this.ensureIplSeriesScheduleSeeded();
  }

  private normalizeRequestedStatus(status?: string): string | undefined {
    if (!status) {
      return undefined;
    }

    const normalized = status.trim().toUpperCase();
    if (normalized === 'UPCOMING') {
      return 'SCHEDULED';
    }

    return normalized;
  }

  private parseScoreText(scoreText: string | null): { runs: number; wickets: number; overs: number } | null {
    if (!scoreText) {
      return null;
    }

    const match = scoreText.match(/(\d+)\s*\/\s*(\d+)\s*\(([\d.]+)\)/);
    if (!match) {
      return null;
    }

    return {
      runs: Number(match[1]),
      wickets: Number(match[2]),
      overs: Number(match[3]),
    };
  }

  private readMatchId(item: Record<string, unknown>): string | null {
    return (
      this.readString(item.id) ??
      this.readString(item.unique_id) ??
      this.readString(item.matchId) ??
      this.readString(item.match_id)
    );
  }

  private readStatus(item: Record<string, unknown> | null): string | null {
    if (!item) {
      return null;
    }

    return (
      this.readString(item.matchStatus) ??
      this.readString(item.ms) ??
      this.readString(item.status) ??
      this.readString(item.state)
    );
  }

  private readBoolean(value: unknown): boolean | null {
    if (typeof value === 'boolean') {
      return value;
    }

    if (typeof value === 'string') {
      if (value === 'true') {
        return true;
      }

      if (value === 'false') {
        return false;
      }
    }

    return null;
  }

  private isLiveStatus(status: string | null): boolean {
    if (!status) {
      return false;
    }

    const normalized = status.trim().toLowerCase();
    return normalized.includes('live') || normalized.includes('ongoing');
  }

  private isIplMatch(item: Record<string, unknown>): boolean {
    const haystack = [
      this.readString(item.name),
      this.readString(item.series),
      this.readString(item.seriesName),
      this.readString(item.info),
      this.readString(item.matchType),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    return haystack.includes('indian premier league') || /\bipl\b/.test(haystack);
  }

  private mapMatchStatus(item: Record<string, unknown>): string {
    const matchEnded = this.readBoolean(item.matchEnded);
    if (matchEnded) {
      return MatchStatus.COMPLETED;
    }

    const matchStarted = this.readBoolean(item.matchStarted);
    if (matchStarted) {
      return MatchStatus.LIVE;
    }

    const status = this.readStatus(item);
    if (!status) {
      return MatchStatus.SCHEDULED;
    }

    const normalized = status.trim().toLowerCase();
    if (normalized.includes('live') || normalized.includes('ongoing')) {
      return MatchStatus.LIVE;
    }

    if (normalized.includes('complete') || normalized.includes('result')) {
      return MatchStatus.COMPLETED;
    }

    return MatchStatus.SCHEDULED;
  }

  private mapStatus(status: string): string {
    const normalized = status.trim().toLowerCase();
    if (normalized.includes('complete') || normalized.includes('result')) {
      return MatchStatus.COMPLETED;
    }

    if (normalized.includes('schedule') || normalized.includes('upcoming')) {
      return MatchStatus.SCHEDULED;
    }

    return MatchStatus.LIVE;
  }

  private toTrackingState(status: string, matchEnded = false): string {
    if (matchEnded || status?.toUpperCase() === MatchStatus.COMPLETED) {
      return MatchStatus.COMPLETED;
    }

    if (status?.toUpperCase() === MatchStatus.LIVE || status?.toUpperCase() === MatchStatus.INNINGS_BREAK) {
      return MatchStatus.LIVE;
    }

    return MatchStatus.SCHEDULED;
  }

  private extractSeriesNameFromText(value: string | null): string | null {
    if (!value) {
      return null;
    }

    return value.toLowerCase().includes('indian premier league') || /\bipl\b/i.test(value)
      ? 'Indian Premier League'
      : null;
  }

  private extractTeamsFromInnings(innings: NormalizedLiveScoreData['innings']): string[] {
    const teams = Array.from(new Set(innings.map((entry) => entry.battingTeam).filter(Boolean)));
    return teams.slice(0, 2);
  }

  private toIstDateKey(value: Date): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(value);
  }

  private fromIstDateKey(dateKey: string): Date {
    return new Date(`${dateKey}T00:00:00+05:30`);
  }

  private toTeamId(teamName: string): string {
    return teamName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  }

  private toTeamShort(teamName: string): string {
    const initials = teamName
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('');

    return initials.slice(0, 4) || teamName.slice(0, 4).toUpperCase();
  }

  private toDate(value: string | null): Date {
    if (!value) {
      return new Date();
    }

    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? new Date() : date;
  }

  private toPlainObject(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }

    return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
  }

  private sanitizeMatchInfoPayload(
    matchData: Record<string, unknown>,
    cachedAt: Date,
  ): Record<string, unknown> {
    const dateTimeGmtSource =
      this.readString(matchData.dateTimeGMT) ??
      this.readString(matchData.dateTime) ??
      this.readString(matchData.date);

    return {
      id: this.readMatchId(matchData),
      name: this.readString(matchData.name),
      matchType: this.readString(matchData.matchType),
      status: this.readStatus(matchData),
      venue: this.readString(matchData.venue),
      date: this.readString(matchData.date),
      dateTimeGMT: dateTimeGmtSource,
      dateTimeIST: this.toIstDateTime(dateTimeGmtSource),
      teams: this.readArray(matchData.teams) ?? [],
      teamInfo: this.readArray(matchData.teamInfo) ?? [],
      score: this.readArray(matchData.score) ?? [],
      tossWinner: this.readString(matchData.tossWinner),
      tossChoice: this.readString(matchData.tossChoice),
      matchWinner: this.readString(matchData.matchWinner),
      seriesId:
        this.readString(matchData.series_id) ??
        this.readString(matchData.seriesId) ??
        this.defaultIplSeriesId,
      fantasyEnabled: this.readBoolean(matchData.fantasyEnabled),
      bbbEnabled: this.readBoolean(matchData.bbbEnabled),
      hasSquad: this.readBoolean(matchData.hasSquad),
      matchStarted: this.readBoolean(matchData.matchStarted),
      matchEnded: this.readBoolean(matchData.matchEnded),
      cachedAt: cachedAt.toISOString(),
      cachedAtIst: this.toIstDateTime(cachedAt),
    };
  }

  private normalizeStoredMatchPayload(
    payload: Record<string, unknown>,
    fallbackTimestamp?: Date,
  ): Record<string, unknown> {
    if (payload.apikey || payload.info || (payload.data && typeof payload.data === 'object')) {
      const normalized = this.sanitizeMatchInfoPayload(
        this.extractPayloadData(payload) ?? payload,
        fallbackTimestamp ?? new Date(),
      );

      if (fallbackTimestamp) {
        return {
          ...normalized,
          publishedAt: fallbackTimestamp.toISOString(),
          publishedAtIst: this.toIstDateTime(fallbackTimestamp),
        };
      }

      return normalized;
    }

    return payload;
  }

  private toIstDateTime(value: string | Date | null): string | null {
    if (!value) {
      return null;
    }

    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
      return null;
    }

    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
      hour12: true,
    }).format(date);
  }

  private readArray(value: unknown): unknown[] | null {
    return Array.isArray(value) ? value : null;
  }

  private readString(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  }

  private toNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }

    if (typeof value === 'string') {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    }

    return null;
  }

  private ensureApiKey(): void {
    if (!this.getAvailableApiKeys().length) {
      throw new Error('Missing CricketData API key');
    }
  }

  private async getWithRetry(path: string, params: Record<string, string | number>) {
    const apiKeys = this.getAvailableApiKeys();
    let lastError: unknown;

    for (let index = 0; index < apiKeys.length; index += 1) {
      const apiKey = apiKeys[index];
      const keyLabel = index === 0 ? 'primary' : 'fallback';
      const requestParams = {
        ...params,
        apikey: apiKey,
      };

      try {
        const response = await this.requestOnce(path, requestParams);
        if (this.isQuotaExhaustedResponse(response.data) && index < apiKeys.length - 1) {
          this.logger.warn(`CRICKETDATA_API quota exhausted on ${keyLabel} key, retrying with fallback key`);
          continue;
        }

        return response;
      } catch (error) {
        lastError = error;
        if (this.shouldFallbackToNextKey(error) && index < apiKeys.length - 1) {
          this.logger.warn(`CRICKETDATA_API request failed on ${keyLabel} key, retrying with fallback key`);
          continue;
        }

        throw error;
      }
    }

    throw lastError instanceof Error ? lastError : new Error('CRICKETDATA_API request failed');
  }

  private async callApi(
    path: string,
    params: Record<string, string | undefined>,
    logKey: string,
  ) {
    this.ensureApiKey();

    try {
      const response = await this.getWithRetry(path, this.withDefaultParams(params));
      this.logger.log(
        JSON.stringify({
          source: 'CRICKETDATA_API',
          matchId: logKey,
          status: 'SUCCESS',
        }),
      );
      return response;
    } catch (error) {
      const message = this.getErrorMessage(error);
      this.logger.warn(
        JSON.stringify({
          source: 'CRICKETDATA_API',
          matchId: logKey,
          status: 'FAILED',
          message,
        }),
      );
      throw error;
    }
  }

  private withDefaultParams(params: Record<string, string | undefined>): Record<string, string> {
    const merged = {
      offset: params.offset ?? '0',
      ...params,
    };

    return Object.fromEntries(
      Object.entries(merged).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    );
  }

  private isRetryableError(error: unknown): boolean {
    return (
      axios.isAxiosError(error) &&
      (error.code === 'ECONNRESET' || error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT')
    );
  }

  private getAvailableApiKeys(): string[] {
    return Array.from(new Set([this.apiKey, this.fallbackApiKey].filter(Boolean)));
  }

  private async requestOnce(path: string, params: Record<string, string | number>) {
    try {
      return await this.client.get(path, { params });
    } catch (error) {
      if (!this.isRetryableError(error)) {
        throw error;
      }

      return this.client.get(path, { params });
    }
  }

  private shouldFallbackToNextKey(error: unknown): boolean {
    if (!axios.isAxiosError(error)) {
      return false;
    }

    return Boolean(
      error.response?.status &&
        [401, 403, 429].includes(error.response.status),
    );
  }

  private isQuotaExhaustedResponse(payload: unknown): boolean {
    if (!payload || typeof payload !== 'object') {
      return false;
    }

    const text = JSON.stringify(payload).toLowerCase();
    const quotaSignals = ['quota', 'limit', 'limit reached', 'credits', 'exhaust', 'daily'];
    const failedSignals = ['fail', 'error', 'exceed'];

    return quotaSignals.some((signal) => text.includes(signal)) && failedSignals.some((signal) => text.includes(signal));
  }

  private getErrorMessage(error: unknown): string {
    if (axios.isAxiosError(error) && error.code === 'ECONNABORTED') {
      return 'CRICKETDATA_API request timed out';
    }

    return error instanceof Error ? error.message : 'CRICKETDATA_API request failed';
  }
}
