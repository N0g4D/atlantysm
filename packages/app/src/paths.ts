/**
 * The app's pages, by path. Each place of the garden gets its own path as its task builds it (TASKS.md T12 to T15).
 * La Forgia and the Santuario are one page, the player's crystals: a crystal is forged, read and attuned in one place.
 * L'Arena is the lobbies and the duels (T14), and Classifica the seasons: their rankings, and their close (T15).
 *
 * The paths are real paths, so the server must answer each with `index.html`. On Vercel that is a rewrite per page in
 * the repository's `vercel.json`, and `scripts/vercel.ts` (part of the package's test) fails while a page here has none.
 * This file holds no React and no DOM, so that the script can read it.
 */
export const PATHS = {
  home: "/",
  crystals: "/cristalli",
  arena: "/arena",
  ranking: "/classifica",
} as const;

export type Path = (typeof PATHS)[keyof typeof PATHS];
