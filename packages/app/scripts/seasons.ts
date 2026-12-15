/**
 * Checks the app's season arithmetic and the words of its countdowns (TASKS.md T15), on fixed values. The package's
 * test runs it.
 *
 * The Classifica decides from these functions which season is in progress, until when a result counts and from when a
 * season can be closed, so they must draw every line where `Garden.sol` draws it (RULES.md §8): `currentSeason()`
 * changes at the season's end, and `_closable` turns true `SEASON_CLOSE_DELAY` after it, both at that very second. A
 * page a second off would offer a close that Garden refuses, or call a result late that still counts.
 *
 * The app's end-to-end test (`scripts/e2e.ts`) then checks the same pages against Garden itself, on a local node.
 */
import assert from "node:assert/strict";
import { formatRemaining } from "../src/format.js";
import { countsUntil, seasonAt, seasonEnd, seasonPhase, seasonStart } from "../src/garden/seasons.js";

// Season 0's calendar on Sepolia (docs/season0-deployment.md): seasons of three days, an hour to publish.
const params = { genesis: 1_796_384_088n, seasonLength: 259_200n, seasonCloseDelay: 3_600n };
const end3 = params.genesis + 3n * params.seasonLength;

// `currentSeason()` is `(block.timestamp - GENESIS) / SEASON_LENGTH + 1`: the first season starts at the deployment.
assert.equal(seasonAt(params, params.genesis), 1n);
assert.equal(seasonAt(params, params.genesis + params.seasonLength - 1n), 1n);
assert.equal(seasonAt(params, params.genesis + params.seasonLength), 2n);
assert.equal(seasonAt(params, end3 - 1n), 3n);
assert.equal(seasonAt(params, end3), 4n);

// A season ends where the next one starts, and its results count for `SEASON_CLOSE_DELAY` more.
assert.equal(seasonStart(params, 1n), params.genesis);
assert.equal(seasonStart(params, 4n), end3);
assert.equal(seasonEnd(params, 3n), end3);
assert.equal(countsUntil(params, 3n), end3 + 3_600n);

// Season 3 as Sepolia saw it: in progress until its end, then an hour in which its results still count and it cannot be
// closed (`_closable` is false, so `publish` counts and `closeSeason` reverts), then closable, from that very second.
assert.equal(seasonPhase(params, 3n, end3 - 1n), "running");
assert.equal(seasonPhase(params, 3n, end3), "counting");
assert.equal(seasonPhase(params, 3n, end3 + 3_599n), "counting");
assert.equal(seasonPhase(params, 3n, end3 + 3_600n), "closable");
assert.equal(seasonPhase(params, 1n, end3), "closable");
// A deployment may have no delay at all: its seasons can be closed the moment they end.
assert.equal(seasonPhase({ ...params, seasonCloseDelay: 0n }, 3n, end3), "closable");

// A countdown drops the seconds, so that it never says more time is left than there is, and says so under a minute.
const minute = 60n;
const hour = 60n * minute;
const day = 24n * hour;
assert.deepEqual(formatRemaining(2n * day + 4n * hour + 13n * minute + 59n), {
  words: "2 giorni, 4 ore e 13 minuti",
  figure: "2 g 4 h",
});
assert.deepEqual(formatRemaining(day), { words: "1 giorno", figure: "1 g 0 h" });
assert.deepEqual(formatRemaining(day + 5n * minute), { words: "1 giorno e 5 minuti", figure: "1 g 0 h" });
assert.deepEqual(formatRemaining(23n * hour + 59n * minute), { words: "23 ore e 59 minuti", figure: "23 h 59 min" });
assert.deepEqual(formatRemaining(hour + minute), { words: "1 ora e 1 minuto", figure: "1 h 1 min" });
assert.deepEqual(formatRemaining(hour), { words: "1 ora", figure: "1 h 0 min" });
assert.deepEqual(formatRemaining(hour - 1n), { words: "59 minuti", figure: "59 min" });
assert.deepEqual(formatRemaining(minute), { words: "1 minuto", figure: "1 min" });
assert.deepEqual(formatRemaining(minute - 1n), { words: "meno di un minuto", figure: "< 1 min" });
assert.deepEqual(formatRemaining(0n), { words: "meno di un minuto", figure: "< 1 min" });

console.log("The season arithmetic follows Garden's, and the countdowns round down.");
