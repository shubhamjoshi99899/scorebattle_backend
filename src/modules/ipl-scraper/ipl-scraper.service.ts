import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import axios, { AxiosInstance } from 'axios';
import * as cheerio from 'cheerio';
import { Model } from 'mongoose';
import { RedisService } from '../../common/redis/redis.service';
import { IplSeason, IplSeasonDocument } from '../../database/schemas/ipl-season.schema';
import {
  IplPointsTable,
  IplPointsTableDocument,
} from '../../database/schemas/ipl-points-table.schema';
import {
  PointsTableEntry,
  PointsTableEntryDocument,
} from '../../database/schemas/points-table.schema';
import { IplPlayoff, IplPlayoffDocument } from '../../database/schemas/ipl-playoff.schema';
import { IplSquad, IplSquadDocument } from '../../database/schemas/ipl-squad.schema';
import { IplTeam, IplTeamDocument } from '../../database/schemas/ipl-team.schema';
import {
  PlayoffResponseRow,
  TeamMasterFilteredResponseRow,
  TeamMasterInclude,
  TeamMasterQuery,
  PointsTableResponseRow,
  SquadResponseRow,
  TeamMasterResponseRow,
  TeamSummary,
} from './interfaces/ipl-team-response.interface';

type ScrapeSeasonOptions = {
  force?: boolean;
};

type CompetitionMeta = {
  year: number;
  competitionId: string;
  feedSource: string;
  statsFeedSource: string;
  statsCoding?: string;
  statsCompetitionId?: string;
  seasonId: number;
};

type CachedTeamLink = {
  name: string;
  slug: string;
  url: string;
  logoUrl?: string;
  shortName?: string;
  titleYears?: number[];
};

type TeamRecord = {
  name: string;
  slug: string;
  logoUrl: string;
  sourceUrl: string;
  shortName?: string;
  titleYears?: number[];
};

@Injectable()
export class IplScraperService implements OnModuleInit {
  private readonly logger = new Logger(IplScraperService.name);
  private readonly client: AxiosInstance;
  private readonly siteBaseUrl = 'https://www.iplt20.com';
  private readonly historyStartYear = 2008;
  private readonly requestTimeoutMs = 10000;
  private readonly cacheTtlSeconds = 6 * 60 * 60;

  constructor(
    @InjectModel(IplSeason.name)
    private readonly seasonModel: Model<IplSeasonDocument>,
    @InjectModel(IplPointsTable.name)
    private readonly pointsTableModel: Model<IplPointsTableDocument>,
    @InjectModel(PointsTableEntry.name)
    private readonly historicalPointsTableModel: Model<PointsTableEntryDocument>,
    @InjectModel(IplPlayoff.name)
    private readonly playoffModel: Model<IplPlayoffDocument>,
    @InjectModel(IplSquad.name)
    private readonly squadModel: Model<IplSquadDocument>,
    @InjectModel(IplTeam.name)
    private readonly teamModel: Model<IplTeamDocument>,
    private readonly redisService: RedisService,
  ) {
    this.client = axios.create({
      timeout: this.requestTimeoutMs,
      headers: {
        'user-agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36',
      },
    });
  }

  async onModuleInit(): Promise<void> {
    setTimeout(() => {
      this.backfillHistoricalSeasons().catch((error: unknown) => {
        this.logger.warn(`Historical IPL scraper bootstrap failed: ${this.getErrorMessage(error)}`);
      });
    }, 0).unref();
  }

  getCurrentSeasonYear(): number {
    return new Date().getFullYear();
  }

  async getPointsTable(year: number): Promise<PointsTableResponseRow[]> {
    const cacheKey = `ipl:scraper:points-table:${year}`;
    const cached = await this.getCachedResponse<PointsTableResponseRow[]>(cacheKey);
    if (cached) {
      return cached;
    }

    let rows = await this.fetchStoredPointsTableRows(year);
    if (!rows.length) {
      await this.scrapeSeason(year, { force: false });
      rows = await this.fetchStoredPointsTableRows(year);
    }

    const response = await this.attachTeamMetaToPointsTable(rows);
    await this.cacheResponse(cacheKey, response);
    return response;
  }

  async getPlayoffs(year: number): Promise<PlayoffResponseRow[]> {
    const cacheKey = `ipl:scraper:playoffs:${year}`;
    const cached = await this.getCachedResponse<PlayoffResponseRow[]>(cacheKey);
    if (cached) {
      return cached;
    }

    let rows = await this.playoffModel
      .find({ seasonYear: year })
      .sort({ matchType: 1, team1: 1, team2: 1 })
      .lean()
      .exec();
    if (!rows.length) {
      await this.scrapeSeason(year, { force: false });
      rows = await this.playoffModel
        .find({ seasonYear: year })
        .sort({ matchType: 1, team1: 1, team2: 1 })
        .lean()
        .exec();
    }

    const response = await this.attachTeamMetaToPlayoffs(rows);
    await this.cacheResponse(cacheKey, response);
    return response;
  }

  async getSquads(year: number): Promise<SquadResponseRow[]> {
    const cacheKey = `ipl:scraper:squads:${year}`;
    const cached = await this.getCachedResponse<SquadResponseRow[]>(cacheKey);
    if (cached) {
      return cached;
    }

    let rows = await this.squadModel.find({ seasonYear: year }).sort({ team: 1, playerName: 1 }).lean().exec();
    if (!rows.length) {
      await this.scrapeSeason(year, { force: false });
      rows = await this.squadModel.find({ seasonYear: year }).sort({ team: 1, playerName: 1 }).lean().exec();
    }

    const response = await this.attachTeamMetaToSquads(rows);
    await this.cacheResponse(cacheKey, response);
    return response;
  }

  async getTeams(): Promise<IplTeam[]> {
    const cacheKey = 'ipl:scraper:teams';
    const cached = await this.getCachedResponse<IplTeam[]>(cacheKey);
    if (cached) {
      return cached;
    }

    let teams = await this.teamModel.find().sort({ name: 1 }).lean().exec();
    if (!teams.length) {
      await this.syncTeams();
      teams = await this.teamModel.find().sort({ name: 1 }).lean().exec();
    }

    await this.cacheResponse(cacheKey, teams);
    return teams;
  }

  async getTeamMasterData(year: number, query: TeamMasterQuery = {}): Promise<TeamMasterFilteredResponseRow[]> {
    const includes = this.parseTeamMasterIncludes(query.include);
    const cacheKey = `ipl:scraper:teams-master:${year}:${this.buildTeamMasterCacheKey(query, includes)}`;
    const cached = await this.getCachedResponse<TeamMasterFilteredResponseRow[]>(cacheKey);
    if (cached) {
      return cached;
    }

    const [teams, pointsTable, squads, playoffs] = await Promise.all([
      this.getTeams(),
      includes.has('pointsTable') ? this.getPointsTable(year) : Promise.resolve([]),
      includes.has('squad') || includes.has('counts') ? this.getSquads(year) : Promise.resolve([]),
      includes.has('playoffs') ? this.getPlayoffs(year) : Promise.resolve([]),
    ]);

    const pointsMap = new Map(pointsTable.map((row) => [this.normalizeTeamName(row.team), row]));
    const squadMap = new Map<string, SquadResponseRow[]>();
    for (const player of this.filterSquadRows(squads, query)) {
      const key = this.normalizeTeamName(player.team);
      const entries = squadMap.get(key) ?? [];
      entries.push(player);
      squadMap.set(key, entries);
    }

    const playoffMap = new Map<string, PlayoffResponseRow[]>();
    for (const playoff of playoffs) {
      for (const teamName of [playoff.team1, playoff.team2]) {
        const key = this.normalizeTeamName(teamName);
        const entries = playoffMap.get(key) ?? [];
        entries.push(playoff);
        playoffMap.set(key, entries);
      }
    }

    const response = teams
      .filter((team) => this.matchesTeamMasterQuery(team, query))
      .map((team) => {
        const key = this.normalizeTeamName(team.name);
        const squad = (squadMap.get(key) ?? []).sort((left, right) => left.playerName.localeCompare(right.playerName));
        const playoffMatches = playoffMap.get(key) ?? [];
        const limitedSquad = this.applySquadLimit(squad, query.squadLimit);

        const row: TeamMasterFilteredResponseRow = {
          seasonYear: year,
        };

        if (includes.has('team')) {
          row.team = {
            name: team.name,
            slug: team.slug,
            logoUrl: team.logoUrl,
            shortName: team.shortName,
            sourceUrl: team.sourceUrl,
            titleYears: team.titleYears ?? [],
            titleCount: team.titleYears?.length ?? 0,
            ownerDetails: team.ownerDetails,
            lastUpdated: team.lastUpdated,
          };
        }

        if (includes.has('pointsTable')) {
          row.pointsTable = pointsMap.get(key) ?? null;
        }

        if (includes.has('squad')) {
          row.squad = limitedSquad;
        }

        if (includes.has('playoffs')) {
          row.playoffMatches = playoffMatches;
        }

        if (includes.has('counts')) {
          row.squadCount = squad.length;
          row.indianPlayersCount = squad.filter((player) => player.nationality === 'Indian').length;
          row.overseasPlayersCount = squad.filter((player) => player.nationality === 'Overseas').length;
        }

        return row;
      })
      .sort((left, right) =>
        (left.team?.name ?? '').localeCompare(right.team?.name ?? ''),
      );

    await this.cacheResponse(cacheKey, response);
    return response;
  }

  private parseTeamMasterIncludes(input?: string): Set<TeamMasterInclude> {
    if (!input?.trim()) {
      return new Set(['team', 'pointsTable', 'squad', 'playoffs', 'counts']);
    }

    const includes = input
      .split(',')
      .map((value) => value.trim())
      .filter((value): value is TeamMasterInclude =>
        ['team', 'pointsTable', 'squad', 'playoffs', 'counts'].includes(value),
      );

    return new Set(includes.length ? includes : ['team', 'pointsTable', 'squad', 'playoffs', 'counts']);
  }

  private buildTeamMasterCacheKey(query: TeamMasterQuery, includes: Set<TeamMasterInclude>): string {
    return [
      Array.from(includes).sort().join(','),
      query.teamSlug?.trim().toLowerCase() ?? '',
      query.teamName?.trim().toLowerCase() ?? '',
      query.role?.trim().toLowerCase() ?? '',
      query.nationality?.trim().toLowerCase() ?? '',
      query.squadLimit ? String(query.squadLimit) : '',
    ].join(':');
  }

  private matchesTeamMasterQuery(team: IplTeam, query: TeamMasterQuery): boolean {
    if (query.teamSlug && team.slug !== query.teamSlug.trim()) {
      return false;
    }

    if (query.teamName && this.normalizeTeamName(team.name) !== this.normalizeTeamName(query.teamName)) {
      return false;
    }

    return true;
  }

  private filterSquadRows(rows: SquadResponseRow[], query: TeamMasterQuery): SquadResponseRow[] {
    return rows.filter((row) => {
      if (query.role && row.role.toLowerCase() !== query.role.trim().toLowerCase()) {
        return false;
      }

      if (query.nationality && row.nationality.toLowerCase() !== query.nationality.trim().toLowerCase()) {
        return false;
      }

      return true;
    });
  }

  private applySquadLimit(rows: SquadResponseRow[], squadLimit?: number): SquadResponseRow[] {
    if (!squadLimit || squadLimit < 1) {
      return rows;
    }

    return rows.slice(0, squadLimit);
  }

  async scrapeSeason(year: number, options: ScrapeSeasonOptions = {}): Promise<void> {
    const force = options.force ?? false;
    const currentSeasonYear = this.getCurrentSeasonYear();
    const shouldSkipHistorical = year < currentSeasonYear && !force;

    if (shouldSkipHistorical) {
      const [hasPoints, hasPlayoffs, hasSquads] = await Promise.all([
        this.hasPointsTableData(year),
        this.playoffModel.exists({ seasonYear: year }),
        this.squadModel.exists({ seasonYear: year }),
      ]);

      if (hasPoints && hasPlayoffs && hasSquads) {
        return;
      }
    }

    const competition = await this.resolveCompetition(year);
    await this.syncTeams();
    const [pointsTable, playoffs, squadEntries] = await Promise.all([
      this.scrapePointsTable(competition),
      this.scrapePlayoffs(competition),
      this.scrapeSquads(competition.year).catch((error: unknown) => {
        this.logger.warn(
          `Squad scrape skipped for IPL ${competition.year}: ${this.getErrorMessage(error)}`,
        );
        return [];
      }),
    ]);

    const lastUpdated = new Date();
    await Promise.all([
      this.replacePointsTable(year, pointsTable, lastUpdated),
      this.replacePlayoffs(year, playoffs, lastUpdated),
      this.replaceSquads(year, squadEntries, lastUpdated),
    ]);

    const finalMatch = playoffs.find((playoff) => playoff.matchType === 'Final');
    await this.seasonModel.updateOne(
      { year },
      {
        $set: {
          year,
          winner: finalMatch?.winner,
          runnerUp: finalMatch
            ? [finalMatch.team1, finalMatch.team2].find((team) => team !== finalMatch.winner)
            : undefined,
          lastUpdated,
        },
      },
      { upsert: true },
    );

    await Promise.all([this.syncTeamTitlesFromSeasons(lastUpdated), this.invalidateSeasonCache(year)]);
  }

  async syncTeams(): Promise<void> {
    const teamLinks = await this.getTeamLinks();
    const teams = await Promise.all(
      teamLinks.map(async (team) => {
        if (team.logoUrl) {
          return {
            name: team.name,
            slug: team.slug,
            logoUrl: team.logoUrl,
            sourceUrl: team.url,
            shortName: team.shortName,
            titleYears: team.titleYears ?? [],
          };
        }

        return this.scrapeTeamRecord(team);
      }),
    );

    const rows = teams.filter((team): team is TeamRecord => Boolean(team));
    if (!rows.length) {
      throw new Error('Unable to scrape IPL team metadata');
    }

    const lastUpdated = new Date();
    await Promise.all(
      rows.map((team) =>
        this.teamModel.updateOne(
          { slug: team.slug },
          {
            $set: {
              ...team,
              titleYears: team.titleYears ?? [],
              lastUpdated,
            },
          },
          { upsert: true },
        ),
      ),
    );

    await this.syncTeamTitlesFromSeasons(lastUpdated);

    await this.invalidateTeamCache();
  }

  private async backfillHistoricalSeasons(): Promise<void> {
    const currentSeasonYear = this.getCurrentSeasonYear();
    for (let year = this.historyStartYear; year < currentSeasonYear; year += 1) {
      try {
        await this.scrapeSeason(year, { force: false });
      } catch (error) {
        this.logger.warn(`Historical IPL scrape failed for ${year}: ${this.getErrorMessage(error)}`);
      }
    }
  }

  private async scrapePointsTable(competition: CompetitionMeta): Promise<Array<Omit<IplPointsTable, 'lastUpdated'>>> {
    const pointsTablePageUrl = `${this.siteBaseUrl}/points-table/men/${competition.year}`;
    const pageHtml = await this.fetchHtmlWithRetry(pointsTablePageUrl);
    const pageRows = this.parsePointsTableFromHtml(pageHtml);
    if (pageRows.length) {
      return pageRows.map((item) => ({
        seasonYear: competition.year,
        team: item.team,
        matches: item.matches,
        wins: item.wins,
        losses: item.losses,
        noResult: item.noResult,
        points: item.points,
        nrr: item.nrr,
        position: item.position,
      }));
    }

    let points: Array<Record<string, unknown>> = [];

    try {
      const jsonp = await this.fetchTextWithRetry(this.buildStandingsFeedUrl(competition));
      const payload = this.parseJsonp<{ points?: Array<Record<string, unknown>> }>(jsonp);
      points = Array.isArray(payload.points) ? payload.points : [];
    } catch (error) {
      this.logger.warn(
        `Primary points table feed unavailable for IPL ${competition.year}: ${this.getErrorMessage(error)}`,
      );
    }

    if (!points.length) {
      const fallback = this.parsePointsTableFromHtml(pageHtml);
      if (!fallback.length) {
        throw new Error(`Unable to scrape points table for ${competition.year}`);
      }

      return fallback.map((item) => ({
        seasonYear: competition.year,
        team: item.team,
        matches: item.matches,
        wins: item.wins,
        losses: item.losses,
        noResult: item.noResult,
        points: item.points,
        nrr: item.nrr,
        position: item.position,
      }));
    }

    return points.map((entry, index) => ({
      seasonYear: competition.year,
      team: this.readString(entry.TeamName) ?? this.readString(entry.TeamCode) ?? `Team ${index + 1}`,
      matches: this.toNumber(entry.Matches),
      wins: this.toNumber(entry.Wins),
      losses: this.toNumber(entry.Loss),
      noResult: this.toNumber(entry.NoResult),
      points: this.toNumber(entry.Points),
      nrr: this.toFloat(entry.NetRunRate),
      position: this.toNumber(entry.OrderNo) || index + 1,
    }));
  }

  private async scrapePlayoffs(competition: CompetitionMeta): Promise<Array<Omit<IplPlayoff, 'lastUpdated'>>> {
    let matches: Array<Record<string, unknown>> = [];

    try {
      const jsonp = await this.fetchTextWithRetry(`${competition.feedSource}/${competition.competitionId}-matchschedule.js`);
      const payload = this.parseJsonp<{ Matchsummary?: Array<Record<string, unknown>> }>(jsonp);
      matches = Array.isArray(payload.Matchsummary) ? payload.Matchsummary : [];
    } catch (error) {
      this.logger.warn(
        `Primary playoffs feed unavailable for IPL ${competition.year}: ${this.getErrorMessage(error)}`,
      );
    }

    const playoffs = matches
      .filter((match) => this.isPlayoffMatch(match))
      .map((match) => ({
        seasonYear: competition.year,
        matchType: this.normalizeMatchType(this.readString(match.MatchOrder) ?? this.readString(match.KO)),
        team1: this.readString(match.HomeTeamName) ?? this.readString(match.FirstBattingTeamName) ?? 'TBD',
        team2: this.readString(match.AwayTeamName) ?? this.readString(match.SecondBattingTeamName) ?? 'TBD',
        winner: this.resolveWinner(match),
        result: this.readString(match.Comments) ?? this.readString(match.Commentss) ?? '',
      }))
      .filter((match) => Boolean(match.matchType));

    if (playoffs.length) {
      return playoffs;
    }

    const html = await this.fetchPlayoffHtmlWithRetry(competition.year);
    const fallbackPlayoffs = this.parsePlayoffsFromHtml(html, competition.year);
    if (!fallbackPlayoffs.length) {
      throw new Error(`Unable to scrape playoffs for ${competition.year}`);
    }

    return fallbackPlayoffs;
  }

  private async scrapeSquads(year: number): Promise<Array<Omit<IplSquad, 'lastUpdated'>>> {
    const teamLinks = await this.getTeamLinks();
    const squads: Array<Omit<IplSquad, 'lastUpdated'>> = [];

    for (const team of teamLinks) {
      const players = await this.scrapeTeamSquad(team, year);
      if (players.length) {
        squads.push(...players);
      }
    }

    return squads;
  }

  private async scrapeTeamSquad(
    team: CachedTeamLink,
    year: number,
  ): Promise<Array<Omit<IplSquad, 'lastUpdated'>>> {
    const urls = [`${team.url}/squad/${year}`, `${team.url}/squad`];

    for (const url of urls) {
      try {
        const html = await this.fetchHtmlWithRetry(url);
        const players = this.parseSquadFromHtml(html, team.name, year);
        if (players.length) {
          return players;
        }
      } catch (error) {
        this.logger.warn(
          `Squad URL unavailable for ${team.name} (${year}) at ${url}: ${this.getErrorMessage(error)}`,
        );
      }
    }

    return [];
  }

  private async resolveCompetition(year: number): Promise<CompetitionMeta> {
    const jsonp = await this.fetchTextWithRetry('https://scores.iplt20.com/ipl/mc/competition.js');
    const payload = this.parseJsonp<{
      division?: Array<Record<string, unknown>>;
      competition?: Array<Record<string, unknown>>;
    }>(jsonp);

    const season = (payload.division ?? []).find((entry) => this.toNumber(entry.SeasonName) === year);
    const seasonId = this.toNumber(season?.SeasonID);
    const competition = (payload.competition ?? []).find(
      (entry) => this.toNumber(entry.SeasonID) === seasonId,
    );

    if (!seasonId || !competition) {
      throw new Error(`Competition metadata not found for IPL ${year}`);
    }

    return {
      year,
      seasonId,
      competitionId: String(competition.CompetitionID),
      feedSource:
        this.readString(competition.feedsource) ??
        'https://ipl-stats-sports-mechanic.s3.ap-south-1.amazonaws.com/ipl/feeds',
      statsFeedSource:
        this.readString(competition.statsFeed) ??
        this.readString(competition.feedsource) ??
        'https://ipl-stats-sports-mechanic.s3.ap-south-1.amazonaws.com/ipl/feeds',
      statsCoding: this.readString(competition.statsCoding) ?? this.readString(competition.CodingType) ?? undefined,
      statsCompetitionId:
        this.readString(competition.statsCID) ?? this.readString(competition.CompetitionID) ?? undefined,
    };
  }

  private async getTeamLinks(): Promise<CachedTeamLink[]> {
    const cacheKey = 'ipl:scraper:team-links';
    const cached = await this.getCachedResponse<CachedTeamLink[]>(cacheKey);
    if (
      cached?.length &&
      cached.every(
        (team) =>
          Boolean(team.url) &&
          typeof team.logoUrl === 'string' &&
          Array.isArray(team.titleYears),
      )
    ) {
      return cached;
    }

    const html = await this.fetchHtmlWithRetry(`${this.siteBaseUrl}/teams`);
    const $ = cheerio.load(html);
    const links = new Map<string, CachedTeamLink>();

    $('.vn-teamsInnerWrp li a[href*="/teams/"]').each((_, element) => {
      const href = $(element).attr('href')?.trim();
      const name = $(element).find('.ap-team-contn h3').first().text().replace(/\s+/g, ' ').trim();
      if (!href || !name) {
        return;
      }

      const normalizedHref = href.startsWith('http') ? href : `${this.siteBaseUrl}${href}`;
      const match = normalizedHref.match(/\/teams\/([^/]+)$/);
      if (!match) {
        return;
      }

      const logoUrl = this.toAbsoluteUrl(
        $(element).find('.vn-team-logo img').first().attr('src')?.trim() ??
          $(element).find('.vn-team-logo-onhover img').first().attr('src')?.trim(),
      );
      const shortName =
        $(element).find('.vn-team-logo-onhover span').first().text().replace(/\s+/g, ' ').trim() ||
        this.extractShortName(name);
      const titleYears = this.parseTitleYears(
        $(element).find('.team-on-hover .trophy-text-align').first().text(),
      );

      links.set(match[1], {
        name,
        slug: match[1],
        url: `${this.siteBaseUrl}/teams/${match[1]}`,
        logoUrl: logoUrl ?? undefined,
        shortName: shortName || undefined,
        titleYears,
      });
    });

    if (!links.size) {
      $('a[href*="/teams/"]').each((_, element) => {
        const href = $(element).attr('href');
        const text = $(element).text().trim();
        if (!href || !text) {
          return;
        }

        const normalizedHref = href.startsWith('http') ? href : `${this.siteBaseUrl}${href}`;
        const match = normalizedHref.match(/\/teams\/([^/]+)$/);
        if (!match) {
          return;
        }

        links.set(match[1], {
          name: text.replace(/\s+/g, ' ').trim(),
          slug: match[1],
          url: `${this.siteBaseUrl}/teams/${match[1]}`,
        });
      });
    }

    const teamLinks = Array.from(links.values()).sort((left, right) => left.name.localeCompare(right.name));
    await this.cacheResponse(cacheKey, teamLinks);
    return teamLinks;
  }

  private async scrapeTeamRecord(team: CachedTeamLink): Promise<TeamRecord | null> {
    const html = await this.fetchHtmlWithRetry(team.url);
    const $ = cheerio.load(html);

    const ogImage = $('meta[property="og:image"]').attr('content')?.trim();
    const logoImg =
      $('.ap-team-logo img').first().attr('src')?.trim() ??
      $('.team-logo img').first().attr('src')?.trim() ??
      $('img[alt*="logo" i]').first().attr('src')?.trim();
    const logoUrl = this.toAbsoluteUrl(ogImage || logoImg);

    if (!logoUrl) {
      this.logger.warn(`Logo URL not found for IPL team ${team.name}`);
      return null;
    }

    const title = $('meta[property="og:title"]').attr('content')?.trim() ?? team.name;
    const shortName =
      this.extractShortName(title) ??
      this.extractShortName($('title').text()) ??
      this.extractShortName(team.name);

    return {
      name: team.name,
      slug: team.slug,
      logoUrl,
      sourceUrl: team.url,
      shortName,
      titleYears: team.titleYears ?? [],
    };
  }

  private parsePointsTableFromHtml(html: string): Array<{
    team: string;
    matches: number;
    wins: number;
    losses: number;
    noResult: number;
    points: number;
    nrr: number;
    position: number;
  }> {
    const $ = cheerio.load(html);
    return $('#pointsdata tr')
      .map((_, row) => {
        const cells = $(row).find('td');
        if (cells.length < 8) {
          return null;
        }

        const team = $(cells[2]).text().replace(/\s+/g, ' ').trim();
        if (!team) {
          return null;
        }

        return {
          team,
          matches: this.toNumber($(cells[3]).text()),
          wins: this.toNumber($(cells[4]).text()),
          losses: this.toNumber($(cells[5]).text()),
          noResult: this.toNumber($(cells[6]).text()),
          nrr: this.toFloat($(cells[7]).text()),
          points: this.toNumber($(cells[10]).text()),
          position: this.toNumber($(cells[0]).text()) || 0,
        };
      })
      .get()
      .filter((row): row is NonNullable<typeof row> => Boolean(row));
  }

  private parsePlayoffsFromHtml(html: string, year: number): Array<Omit<IplPlayoff, 'lastUpdated'>> {
    const $ = cheerio.load(html);
    return $('.qualifer1-div')
      .map((_, element) => {
        const matchType = this.normalizeMatchType($(element).find('.quali-title-stadium h2').text());
        const teams = $(element)
          .find('.teams-1 h4')
          .map((__, item) => $(item).text().replace(/\s+/g, ' ').trim())
          .get()
          .filter(Boolean);

        if (!matchType || teams.length < 2) {
          return null;
        }

        return {
          seasonYear: year,
          matchType,
          team1: teams[0],
          team2: teams[1],
          winner: teams.find((team) => team !== 'TBD'),
          result: '',
        };
      })
      .get()
      .filter((row): row is NonNullable<typeof row> => Boolean(row));
  }

  private parseSquadFromHtml(
    html: string,
    team: string,
    seasonYear: number,
  ): Array<Omit<IplSquad, 'lastUpdated'>> {
    const $ = cheerio.load(html);
    const squad: Array<Omit<IplSquad, 'lastUpdated'>> = [];

    $('.ih-pcard-wrap').each((_, section) => {
      const sectionRole = $(section).find('.what-r-u-text').first().text().replace(/\s+/g, ' ').trim();
      $(section)
        .find('li.ih-pcard1')
        .each((__, playerCard) => {
          const playerName = $(playerCard).find('.ih-p-name h2').first().text().replace(/\s+/g, ' ').trim();
          const role = $(playerCard).find('.ih-p-img > span').first().text().replace(/\s+/g, ' ').trim();
          if (!playerName) {
            return;
          }

          squad.push({
            seasonYear,
            team,
            playerName,
            role: role || sectionRole || 'Unknown',
            nationality: $(playerCard).find('img[src*="foreign-player"]').length ? 'Overseas' : 'Indian',
          });
        });
    });

    return squad;
  }

  private async replacePointsTable(
    year: number,
    rows: Array<Omit<IplPointsTable, 'lastUpdated'>>,
    lastUpdated: Date,
  ): Promise<void> {
    const currentSeasonYear = this.getCurrentSeasonYear();

    if (year >= currentSeasonYear) {
      await Promise.all([
        this.pointsTableModel.deleteMany({ seasonYear: year }).exec(),
        this.historicalPointsTableModel.deleteMany({ seasonYear: year }).exec(),
      ]);

      if (!rows.length) {
        return;
      }

      await this.pointsTableModel.insertMany(rows.map((row) => ({ ...row, lastUpdated })), { ordered: false });
      return;
    }

    await Promise.all([
      this.historicalPointsTableModel.deleteMany({ seasonYear: year }).exec(),
      this.pointsTableModel.deleteMany({ seasonYear: year }).exec(),
    ]);

    if (!rows.length) {
      return;
    }

    await this.historicalPointsTableModel.insertMany(
      rows.map((row) => ({
        seasonYear: row.seasonYear,
        team: row.team,
        played: row.matches,
        won: row.wins,
        lost: row.losses,
        noResult: row.noResult,
        netRunRate: row.nrr,
        points: row.points,
        position: row.position,
        updatedAt: lastUpdated,
      })),
      { ordered: false },
    );
  }

  private async replacePlayoffs(
    year: number,
    rows: Array<Omit<IplPlayoff, 'lastUpdated'>>,
    lastUpdated: Date,
  ): Promise<void> {
    await this.playoffModel.deleteMany({ seasonYear: year }).exec();
    if (!rows.length) {
      return;
    }

    await this.playoffModel.insertMany(rows.map((row) => ({ ...row, lastUpdated })), { ordered: false });
  }

  private async replaceSquads(
    year: number,
    rows: Array<Omit<IplSquad, 'lastUpdated'>>,
    lastUpdated: Date,
  ): Promise<void> {
    await this.squadModel.deleteMany({ seasonYear: year }).exec();
    if (!rows.length) {
      return;
    }

    await this.squadModel.insertMany(rows.map((row) => ({ ...row, lastUpdated })), { ordered: false });
  }

  private async attachTeamMetaToPointsTable(rows: IplPointsTable[]): Promise<PointsTableResponseRow[]> {
    const teamMap = await this.getTeamSummaryMap(rows.map((row) => row.team));
    return rows.map((row) => ({
      ...row,
      teamMeta: teamMap.get(this.normalizeTeamName(row.team)) ?? null,
    }));
  }

  private async fetchStoredPointsTableRows(year: number): Promise<IplPointsTable[]> {
    const currentSeasonYear = this.getCurrentSeasonYear();
    if (year >= currentSeasonYear) {
      return this.pointsTableModel.find({ seasonYear: year }).sort({ position: 1, team: 1 }).lean().exec();
    }

    const legacyRows = await this.historicalPointsTableModel
      .find({ seasonYear: year })
      .sort({ position: 1, team: 1 })
      .lean()
      .exec();

    return legacyRows.map((row) => ({
      seasonYear: row.seasonYear ?? year,
      team: row.team ?? '',
      matches: row.played ?? 0,
      wins: row.won ?? 0,
      losses: row.lost ?? 0,
      noResult: row.noResult ?? 0,
      points: row.points ?? 0,
      nrr: row.netRunRate ?? 0,
      position: row.position ?? 0,
      lastUpdated: row.updatedAt,
    }));
  }

  private buildStandingsFeedUrl(competition: CompetitionMeta): string {
    const statsCompetitionId = competition.statsCompetitionId ?? competition.competitionId;
    if ((competition.statsCoding ?? '').toLowerCase() === 't20lite') {
      return `${competition.statsFeedSource}/stats/${statsCompetitionId}-groupstandings.js`;
    }

    return `${competition.statsFeedSource}/stats/${statsCompetitionId}/groupstandings.js`;
  }

  private async hasPointsTableData(year: number): Promise<boolean> {
    const currentSeasonYear = this.getCurrentSeasonYear();
    if (year >= currentSeasonYear) {
      return Boolean(await this.pointsTableModel.exists({ seasonYear: year }));
    }

    return Boolean(await this.historicalPointsTableModel.exists({ seasonYear: year }));
  }

  private async attachTeamMetaToPlayoffs(rows: IplPlayoff[]): Promise<PlayoffResponseRow[]> {
    const teamMap = await this.getTeamSummaryMap(
      rows
        .flatMap((row) => [row.team1, row.team2, row.winner])
        .filter((teamName): teamName is string => Boolean(teamName)),
    );

    return rows.map((row) => ({
      ...row,
      winner: row.winner ?? '',
      result: row.result ?? '',
      team1Meta: teamMap.get(this.normalizeTeamName(row.team1)) ?? null,
      team2Meta: teamMap.get(this.normalizeTeamName(row.team2)) ?? null,
      winnerMeta: teamMap.get(this.normalizeTeamName(row.winner ?? null)) ?? null,
    }));
  }

  private async attachTeamMetaToSquads(rows: IplSquad[]): Promise<SquadResponseRow[]> {
    const teamMap = await this.getTeamSummaryMap(rows.map((row) => row.team));
    return rows.map((row) => ({
      ...row,
      teamMeta: teamMap.get(this.normalizeTeamName(row.team)) ?? null,
    }));
  }

  private async getTeamSummaryMap(teamNames: string[]): Promise<Map<string, TeamSummary>> {
    const normalizedTeamNames = Array.from(
      new Set(teamNames.map((teamName) => this.normalizeTeamName(teamName)).filter(Boolean)),
    );
    if (!normalizedTeamNames.length) {
      return new Map();
    }

    const teams = await this.teamModel.find().lean().exec();
    if (!teams.length) {
      return new Map();
    }

    const teamMap = new Map<string, TeamSummary>();
    for (const team of teams) {
      const key = this.normalizeTeamName(team.name);
      if (!normalizedTeamNames.includes(key)) {
        continue;
      }

      teamMap.set(key, {
        name: team.name,
        slug: team.slug,
        logoUrl: team.logoUrl,
        shortName: team.shortName,
      });
    }

    return teamMap;
  }

  private async invalidateSeasonCache(year: number): Promise<void> {
    await Promise.all([
      this.redisService.set(`ipl:scraper:points-table:${year}`, JSON.stringify(null), 1),
      this.redisService.set(`ipl:scraper:playoffs:${year}`, JSON.stringify(null), 1),
      this.redisService.set(`ipl:scraper:squads:${year}`, JSON.stringify(null), 1),
      this.redisService.set(`ipl:scraper:teams-master:${year}`, JSON.stringify(null), 1),
    ]);
  }

  private async invalidateTeamCache(): Promise<void> {
    await this.redisService.set('ipl:scraper:teams', JSON.stringify(null), 1);
  }

  private async syncTeamTitlesFromSeasons(lastUpdated: Date): Promise<void> {
    const seasons = await this.seasonModel
      .find({
        winner: { $exists: true, $ne: null },
      })
      .lean()
      .exec();

    const teams = await this.teamModel.find().lean().exec();
    if (!teams.length) {
      return;
    }

    const officialTeamTitles = new Map<string, number[]>();
    const officialTeamLinks = await this.getTeamLinks().catch(() => []);
    for (const team of officialTeamLinks) {
      officialTeamTitles.set(
        this.normalizeTeamName(team.name),
        Array.isArray(team.titleYears) ? team.titleYears : [],
      );
    }

    const titleYearsByWinner = new Map<string, number[]>();
    for (const season of seasons) {
      if (!season.winner) {
        continue;
      }

      const key = this.normalizeTeamName(season.winner);
      const years = titleYearsByWinner.get(key) ?? [];
      years.push(season.year);
      titleYearsByWinner.set(key, years);
    }

    await Promise.all(
      teams.map((team) =>
        this.teamModel.updateOne(
          { slug: team.slug },
          {
            $set: {
              titleYears: (
                officialTeamTitles.get(this.normalizeTeamName(team.name)) ??
                titleYearsByWinner.get(this.normalizeTeamName(team.name)) ??
                []
              ).sort((left, right) => left - right),
              lastUpdated,
            },
          },
        ),
      ),
    );
  }

  private parseTitleYears(value: string): number[] {
    return value
      .split('|')
      .map((year) => Number.parseInt(year.trim(), 10))
      .filter((year) => Number.isFinite(year));
  }

  private async fetchPlayoffHtmlWithRetry(year: number): Promise<string> {
    const response = await this.fetchJsonWithRetry<{ html?: string }>(`${this.siteBaseUrl}/getBracketFixture?year=${year}`);
    if (response.html) {
      return response.html;
    }

    return this.fetchHtmlWithRetry(`${this.siteBaseUrl}/matches/playoffs`);
  }

  private async fetchHtmlWithRetry(url: string): Promise<string> {
    return this.withRetry(async () => {
      const response = await this.client.get<string>(url, { responseType: 'text' });
      return response.data;
    });
  }

  private async fetchTextWithRetry(url: string): Promise<string> {
    return this.withRetry(async () => {
      const response = await this.client.get<string>(url, { responseType: 'text' });
      return response.data;
    });
  }

  private async fetchJsonWithRetry<T>(url: string): Promise<T> {
    return this.withRetry(async () => {
      const response = await this.client.get<T>(url, { responseType: 'json' });
      return response.data;
    });
  }

  private async withRetry<T>(operation: () => Promise<T>): Promise<T> {
    let lastError: unknown;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        lastError = error;
        this.logger.warn(`IPL scrape attempt ${attempt} failed: ${this.getErrorMessage(error)}`);
      }
    }

    throw lastError instanceof Error ? lastError : new Error('IPL scrape failed');
  }

  private parseJsonp<T>(input: string): T {
    const normalized = input.trim().replace(/^[^(]+\(/, '').replace(/\);\s*$/, '');
    return JSON.parse(normalized) as T;
  }

  private isPlayoffMatch(match: Record<string, unknown>): boolean {
    const label = this.normalizeMatchType(this.readString(match.MatchOrder) ?? this.readString(match.KO));
    return ['Qualifier 1', 'Qualifier 2', 'Eliminator', 'Final'].includes(label);
  }

  private normalizeMatchType(value: string | null): string {
    if (!value) {
      return '';
    }

    const normalized = value.replace(/\s+/g, ' ').trim();
    const knownMatchTypes = ['Qualifier 1', 'Qualifier 2', 'Eliminator', 'Final'];
    return knownMatchTypes.find((matchType) => normalized.toLowerCase() === matchType.toLowerCase()) ?? normalized;
  }

  private resolveWinner(match: Record<string, unknown>): string {
    const result = this.readString(match.Comments) ?? this.readString(match.Commentss) ?? '';
    const winningTeamId = this.readString(match.WinningTeamID);
    if (winningTeamId) {
      if (winningTeamId === this.readString(match.HomeTeamID)) {
        return this.readString(match.HomeTeamName) ?? '';
      }

      if (winningTeamId === this.readString(match.AwayTeamID)) {
        return this.readString(match.AwayTeamName) ?? '';
      }
    }

    const homeTeam = this.readString(match.HomeTeamName) ?? '';
    const awayTeam = this.readString(match.AwayTeamName) ?? '';

    if (result.toLowerCase().includes(homeTeam.toLowerCase())) {
      return homeTeam;
    }

    if (result.toLowerCase().includes(awayTeam.toLowerCase())) {
      return awayTeam;
    }

    return '';
  }

  private readString(value: unknown): string | null {
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }

    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }

    return null;
  }

  private toNumber(value: unknown): number {
    const input = this.readString(value);
    if (!input) {
      return 0;
    }

    const parsed = Number.parseInt(input, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private toFloat(value: unknown): number {
    const input = this.readString(value);
    if (!input) {
      return 0;
    }

    const parsed = Number.parseFloat(input);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private async getCachedResponse<T>(key: string): Promise<T | null> {
    const cached = await this.redisService.get(key);
    if (!cached) {
      return null;
    }

    try {
      return JSON.parse(cached) as T;
    } catch {
      return null;
    }
  }

  private async cacheResponse<T>(key: string, value: T): Promise<void> {
    await this.redisService.set(key, JSON.stringify(value), this.cacheTtlSeconds);
  }

  private extractShortName(value: string | null): string | undefined {
    if (!value) {
      return undefined;
    }

    const match = value.match(/\b([A-Z]{2,5})\b/);
    return match?.[1];
  }

  private normalizeTeamName(value: string | null): string {
    return (value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  private toAbsoluteUrl(value: string | null | undefined): string | null {
    if (!value) {
      return null;
    }

    if (value.startsWith('http://') || value.startsWith('https://')) {
      return value;
    }

    if (value.startsWith('//')) {
      return `https:${value}`;
    }

    if (value.startsWith('/')) {
      return `${this.siteBaseUrl}${value}`;
    }

    return `${this.siteBaseUrl}/${value.replace(/^\.?\//, '')}`;
  }

  private getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Unknown IPL scraper error';
  }
}
