import { Match } from '../../../database/schemas/match.schema';
import { LiveScore } from '../../../database/schemas/live-score.schema';
import { Scorecard } from '../../../database/schemas/scorecard.schema';
import { MatchDateGroup, MatchesGroupedResponse } from './matches-grouped-response.interface';

export type FrontendHomeResponse = MatchesGroupedResponse & {
  topTeams: unknown[];
  featuredResults: unknown[];
};

export type FrontendFixturesResponse = Pick<
  MatchesGroupedResponse,
  'live' | 'today' | 'tomorrow' | 'upcomingByDate'
>;

export type FrontendResultsResponse = Pick<MatchesGroupedResponse, 'completedByDate'>;

export type MatchSummaryResponse = {
  match: Match;
  liveScore: LiveScore | null;
  resolvedScore: unknown | null;
  scorecard: Scorecard | null;
  history: unknown | null;
  isLive: boolean;
  isCompleted: boolean;
  isStale: boolean;
  lastUpdated: string | null;
};

export type CurrentMatchResponse = {
  type: 'live' | 'upcoming' | 'none';
  summary: MatchSummaryResponse | null;
};

export type TeamProfileResponse = {
  seasonYear: number;
  team: unknown;
  pointsTable?: unknown | null;
  squad?: unknown[];
  playoffMatches?: unknown[];
  squadCount?: number;
  indianPlayersCount?: number;
  overseasPlayersCount?: number;
  recentMatches: Match[];
  upcomingMatches: Match[];
  completedMatches: Match[];
};
