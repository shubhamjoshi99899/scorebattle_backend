import { IplTeam } from '../../../database/schemas/ipl-team.schema';

export type TeamSummary = Pick<IplTeam, 'name' | 'slug' | 'logoUrl' | 'shortName'>;

export type PointsTableResponseRow = {
  seasonYear: number;
  team: string;
  matches: number;
  wins: number;
  losses: number;
  noResult?: number;
  points: number;
  nrr: number;
  position: number;
  lastUpdated?: Date;
  teamMeta: TeamSummary | null;
};

export type PlayoffResponseRow = {
  seasonYear: number;
  matchType: string;
  team1: string;
  team2: string;
  winner: string;
  result: string;
  lastUpdated?: Date;
  team1Meta: TeamSummary | null;
  team2Meta: TeamSummary | null;
  winnerMeta: TeamSummary | null;
};

export type SquadResponseRow = {
  seasonYear: number;
  team: string;
  playerName: string;
  role: string;
  nationality: string;
  lastUpdated?: Date;
  teamMeta: TeamSummary | null;
};

export type TeamMasterResponseRow = {
  seasonYear: number;
  team: TeamSummary & {
    sourceUrl?: string;
    titleYears?: number[];
    titleCount: number;
    ownerDetails?: string;
    lastUpdated?: Date;
  };
  pointsTable: PointsTableResponseRow | null;
  squad: SquadResponseRow[];
  playoffMatches: PlayoffResponseRow[];
  squadCount: number;
  indianPlayersCount: number;
  overseasPlayersCount: number;
};

export type TeamMasterInclude = 'team' | 'pointsTable' | 'squad' | 'playoffs' | 'counts';

export type TeamMasterQuery = {
  teamSlug?: string;
  teamName?: string;
  include?: string;
  role?: string;
  nationality?: string;
  squadLimit?: number;
};

export type TeamMasterFilteredResponseRow = {
  seasonYear: number;
  team?: TeamMasterResponseRow['team'];
  pointsTable?: PointsTableResponseRow | null;
  squad?: SquadResponseRow[];
  playoffMatches?: PlayoffResponseRow[];
  squadCount?: number;
  indianPlayersCount?: number;
  overseasPlayersCount?: number;
};
