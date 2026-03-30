export const EVENTS = {
  SCORE_UPDATED: 'score.updated',
  MATCH_STARTED: 'match.started',
  MATCH_COMPLETED: 'match.completed',
  MATCH_STATUS_CHANGED: 'match.status.changed',
} as const;

export type AppEvent = (typeof EVENTS)[keyof typeof EVENTS];
