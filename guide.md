# Frontend API Integration Guide

This guide covers the frontend-facing APIs available in the IPL backend and how they should be used in the UI.

## Base URL

Use your deployed backend URL or local URL during development.

```txt
http://127.0.0.1:3000
```

## Standard Response Format

All successful APIs return this wrapper:

```json
{
  "status": "success",
  "data": {},
  "timestamp": "2026-03-29T15:00:00.000Z"
}
```

For frontend integration, read from the `data` field.

## Recommended Frontend Data Flow

1. Load `GET /ipl/teams` once at app startup and cache it in frontend state.
2. Use `GET /matches` for match listing.
3. Use `GET /matches/:matchId` for match details.
4. Use `GET /matches/:matchId/score` for live score screens.
5. Use `GET /matches/:matchId/scorecard` for scorecard tabs.
6. Use `GET /ipl/:year/points-table` for season standings.
7. Use `GET /ipl/:year/playoffs` for playoff brackets/results.
8. Use `GET /ipl/:year/squads` for team squad pages.

## Teams API

### GET `/ipl/teams`

Returns the master IPL teams collection. This should be treated as the canonical source for team logos and reusable team metadata.

Example:

```json
{
  "status": "success",
  "data": [
    {
      "slug": "chennai-super-kings",
      "name": "Chennai Super Kings",
      "shortName": "CSK",
      "logoUrl": "https://...",
      "sourceUrl": "https://www.iplt20.com/teams/chennai-super-kings",
      "titleYears": [2010, 2011, 2018, 2021, 2023],
      "ownerDetails": null,
      "lastUpdated": "2026-03-29T15:00:00.000Z"
    }
  ],
  "timestamp": "2026-03-29T15:00:00.000Z"
}
```

Recommended usage:

- Build a map by `name` and `slug`
- Use `logoUrl` everywhere in the UI
- Extend this response later for owner details, transfers, trophies, and team profile sections

## Matches APIs

### GET `/matches`

Returns all persisted IPL matches.

Optional query:

```txt
/matches?status=LIVE
/matches?status=UPCOMING
/matches?status=COMPLETED
```

Example match fields:

```json
{
  "matchId": "55fe0f15-6eb0-4ad5-835b-5564be4f6a21",
  "series": "Indian Premier League",
  "seriesId": "87c62aac-bc3c-4738-ab93-19da0690488f",
  "startTime": "2026-03-28T08:30:00.000Z",
  "status": "COMPLETED",
  "teamA": {
    "id": "royal-challengers-bengaluru",
    "name": "Royal Challengers Bengaluru",
    "short": "RCBW"
  },
  "teamB": {
    "id": "sunrisers-hyderabad",
    "name": "Sunrisers Hyderabad",
    "short": "SRH"
  },
  "venue": "M.Chinnaswamy Stadium, Bengaluru"
}
```

Frontend note:

- `teamA.name` and `teamB.name` can be joined with `/ipl/teams` to resolve logo URLs if needed

### GET `/matches/:matchId`

Returns one stored IPL match entry by match id.

Use this for:

- match details header
- status
- venue
- teams
- scheduled time

## Live Score APIs

### GET `/matches/:matchId/score`

Returns the latest stored live score for a match.

Use this for:

- live score cards
- innings progress
- overs / runs / wickets widgets

If no live score exists yet, the API may return `404`.

## Scorecard APIs

### GET `/matches/:matchId/scorecard`

Returns the stored scorecard array for a match.

Use this for:

- batting card
- bowling card
- innings breakdown

If no scorecard exists yet, the API returns an empty `data` array.

## IPL Points Table API

### GET `/ipl/:year/points-table`

Example:

```txt
/ipl/2026/points-table
```

Returns the scraper-backed points table for a season.

Example row:

```json
{
  "seasonYear": 2026,
  "team": "Chennai Super Kings",
  "matches": 14,
  "wins": 9,
  "losses": 4,
  "noResult": 1,
  "points": 19,
  "nrr": 0.821,
  "position": 1,
  "lastUpdated": "2026-03-29T15:00:00.000Z",
  "teamMeta": {
    "name": "Chennai Super Kings",
    "slug": "chennai-super-kings",
    "logoUrl": "https://...",
    "shortName": "CSK"
  }
}
```

Frontend note:

- Prefer `teamMeta.logoUrl` directly for standings UI
- `teamMeta` may be `null` if a team lookup is missing, so keep a fallback state

## IPL Playoffs API

### GET `/ipl/:year/playoffs`

Example:

```txt
/ipl/2026/playoffs
```

Example row:

```json
{
  "seasonYear": 2026,
  "matchType": "Final",
  "team1": "Mumbai Indians",
  "team2": "Chennai Super Kings",
  "winner": "Mumbai Indians",
  "result": "Mumbai Indians won by 5 wickets",
  "team1Meta": {
    "name": "Mumbai Indians",
    "slug": "mumbai-indians",
    "logoUrl": "https://...",
    "shortName": "MI"
  },
  "team2Meta": {
    "name": "Chennai Super Kings",
    "slug": "chennai-super-kings",
    "logoUrl": "https://...",
    "shortName": "CSK"
  },
  "winnerMeta": {
    "name": "Mumbai Indians",
    "slug": "mumbai-indians",
    "logoUrl": "https://...",
    "shortName": "MI"
  }
}
```

Use this for:

- playoff bracket screens
- final result cards
- winner presentation UI

## IPL Squads API

### GET `/ipl/:year/squads`

Example:

```txt
/ipl/2026/squads
```

Example row:

```json
{
  "seasonYear": 2026,
  "team": "Rajasthan Royals",
  "playerName": "Sanju Samson",
  "role": "Wicketkeeper Batter",
  "nationality": "Indian",
  "teamMeta": {
    "name": "Rajasthan Royals",
    "slug": "rajasthan-royals",
    "logoUrl": "https://...",
    "shortName": "RR"
  }
}
```

Use this for:

- team squad pages
- player listing by team
- grouped squad cards

Recommended frontend grouping:

- group by `team`
- within team, group by `role` if needed

## Legacy Points Table API

### GET `/points-table`

This is the older points table endpoint kept for compatibility.

For all new frontend work, prefer:

```txt
GET /ipl/:year/points-table
```

## Error Handling

Typical not-found shape:

```json
{
  "status": "error",
  "message": "Match <id> not found",
  "timestamp": "2026-03-29T15:00:00.000Z"
}
```

Frontend handling recommendation:

- show empty state on `404`
- show retry state on `5xx`
- do not assume `teamMeta` is always present

## Suggested Frontend Cache Strategy

- Cache `/ipl/teams` aggressively in memory or local storage
- Cache `/ipl/:year/points-table` by season
- Revalidate `/matches` periodically on live screens
- Poll `/matches/:matchId/score` during live matches only
- Fetch `/matches/:matchId/scorecard` on demand when scorecard tab opens

## Useful Local Calls

```bash
curl http://127.0.0.1:3000/ipl/teams
curl http://127.0.0.1:3000/matches
curl http://127.0.0.1:3000/ipl/2026/points-table
curl http://127.0.0.1:3000/ipl/2026/playoffs
curl http://127.0.0.1:3000/ipl/2026/squads
```
