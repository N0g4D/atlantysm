/**
 * Checks that the repository's `vercel.json` builds this app and serves every one of its pages (TASKS.md T16,
 * SEASON0.md §4, On Vercel).
 *
 * The app's pages are real paths (`src/paths.ts`), and Vercel answers a path that is neither a file of the build nor a
 * rewrite with `404.html`. A page added without its rewrite works when the player reaches it from inside the app, and
 * fails when it is loaded or reloaded at its own address, which is how a link to it arrives. The package's test runs
 * this script, and it fails:
 * - until every page but the home, which is `index.html` itself, has its rewrite, and while a rewrite names a page the
 *   app does not have;
 * - unless a trailing slash is redirected away: a rewrite matches its path exactly, so `/arena/` would be a 404;
 * - if the COEP header, when there is one, does not cover every path. The encrypt worker's script must carry it too,
 *   or the browser refuses to start the worker in an isolated page.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PATHS } from "../src/paths.js";

const file = resolve(dirname(fileURLToPath(import.meta.url)), "../../../vercel.json");

interface Rewrite {
  source: string;
  destination: string;
}

interface HeaderRule {
  source: string;
  headers: { key: string; value: string }[];
}

interface VercelConfig {
  buildCommand?: string;
  outputDirectory?: string;
  trailingSlash?: boolean;
  rewrites?: Rewrite[];
  headers?: HeaderRule[];
}

const config = JSON.parse(readFileSync(file, "utf8")) as VercelConfig;
const problems: string[] = [];

if (config.buildCommand !== "pnpm --filter app build") {
  problems.push(`buildCommand is ${JSON.stringify(config.buildCommand)}, not "pnpm --filter app build"`);
}
if (config.outputDirectory !== "packages/app/dist") {
  problems.push(`outputDirectory is ${JSON.stringify(config.outputDirectory)}, not "packages/app/dist"`);
}
if (config.trailingSlash !== false) {
  problems.push(`trailingSlash is ${JSON.stringify(config.trailingSlash)}, not false`);
}

const pages = Object.values(PATHS).filter((path) => path !== PATHS.home);
const rewritten = new Map((config.rewrites ?? []).map((rewrite) => [rewrite.source, rewrite.destination]));
for (const page of pages) {
  if (rewritten.get(page) !== "/index.html") problems.push(`${page} has no rewrite to /index.html`);
}
for (const source of rewritten.keys()) {
  if (!(pages as string[]).includes(source)) problems.push(`the rewrite of ${source} names no page of src/paths.ts`);
}

for (const rule of config.headers ?? []) {
  const embedder = rule.headers.some((header) => header.key.toLowerCase() === "cross-origin-embedder-policy");
  if (embedder && rule.source !== "/(.*)") {
    problems.push(`the COEP header covers ${rule.source} only, not every path ("/(.*)")`);
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`vercel.json: ${problem}.`);
  process.exit(1);
}
console.log(`vercel.json builds the app and serves its pages: ${pages.join(", ")}.`);
