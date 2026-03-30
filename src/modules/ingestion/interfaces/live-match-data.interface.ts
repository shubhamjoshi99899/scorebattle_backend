export interface MatchTeamInfo {
  id: string;
  name: string;
  short: string;
}

export interface InningScore {
  battingTeam: string;
  runs: number;
  wickets: number;
  overs: number;
}

export interface MatchEvent {
  type: string;
  player: string;
}

export interface BattingScorecardEntry {
  player: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
}

export interface BowlingScorecardEntry {
  player: string;
  overs: number;
  runs: number;
  wickets: number;
}

export interface MatchMetadata {
  matchId: string;
  series: string;
  status: string;
  startTime: string;
  venue: string;
  teamA: MatchTeamInfo;
  teamB: MatchTeamInfo;
  lastUpdated: string;
}

export interface NormalizedLiveScoreData {
  innings: InningScore[];
  summary: string;
  status: string;
}

export interface NormalizedLiveMatchPayload {
  match: MatchMetadata;
  liveScore: {
    matchId: string;
    innings: InningScore[];
    summary: string;
    status: string;
    lastEvent: MatchEvent;
    updatedAt: string;
  };
  scorecard: {
    matchId: string;
    batting: BattingScorecardEntry[];
    bowling: BowlingScorecardEntry[];
    updatedAt: string;
  };
}

export interface IngestionMatchTarget {
  matchId: string;
  forceFallback?: boolean;
}
