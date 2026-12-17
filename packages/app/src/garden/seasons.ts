/**
 * Garden's calendar (RULES.md §8): which season a moment falls in, when a season ends, until when its results count and
 * from when it can be closed. Seasons follow one another from the deployment, so all of it is arithmetic on three of
 * Garden's parameters and the chain's time, with every line drawn where `Garden.sol` draws it (`currentSeason`,
 * `_closable`).
 *
 * This file imports nothing, so that `scripts/seasons.ts`, part of the package's test, can check it on fixed values.
 */

/** The parameters the calendar is made of, in seconds, as Garden counts them. */
export interface SeasonParams {
  /** When season 1 started: Garden's deployment. */
  genesis: bigint;
  seasonLength: bigint;
  /** How long after a season ends a result still counts for it, and the season cannot be closed yet. */
  seasonCloseDelay: bigint;
}

/** The season in progress at `time`, numbered from 1: Garden's `currentSeason()` in a block of that time. */
export function seasonAt(params: SeasonParams, time: bigint): bigint {
  return (time - params.genesis) / params.seasonLength + 1n;
}

/** When a season starts, in seconds: season 1 at Garden's deployment, each one `seasonLength` after the one before. */
export function seasonStart(params: SeasonParams, season: bigint): bigint {
  return params.genesis + (season - 1n) * params.seasonLength;
}

/** When a season ends: the first second of the next one. A duel fought from then on belongs to the next season. */
export function seasonEnd(params: SeasonParams, season: bigint): bigint {
  return params.genesis + season * params.seasonLength;
}

/**
 * The moment a duel's result stops counting for its season (RULES.md §8): `SEASON_CLOSE_DELAY` after the season ends.
 * Garden counts a result published while `block.timestamp` is before it (`_closable`), so it is the first second that
 * no longer counts, and the first in which the season can be closed.
 */
export function countsUntil(params: SeasonParams, season: bigint): bigint {
  return seasonEnd(params, season) + params.seasonCloseDelay;
}

/**
 * Where a season that nobody has closed stands at `time`:
 * - `running`: it is the season in progress, and duels are fought in it;
 * - `counting`: it has ended, and the results of its duels still count for it, so its ranking can still change and it
 *   cannot be closed;
 * - `closable`: its ranking is final, and anyone can close it.
 */
export type SeasonPhase = "running" | "counting" | "closable";

export function seasonPhase(params: SeasonParams, season: bigint, time: bigint): SeasonPhase {
  if (season >= seasonAt(params, time)) return "running";
  return time < countsUntil(params, season) ? "counting" : "closable";
}
