import { Match } from '../../../database/schemas/match.schema';

export type MatchDateGroup = {
  date: string;
  matches: Match[];
};

export type MatchesGroupedResponse = {
  live: Match[];
  today: Match[];
  tomorrow: Match[];
  upcomingByDate: MatchDateGroup[];
  completedByDate: MatchDateGroup[];
};
