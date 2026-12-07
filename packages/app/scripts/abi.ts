/**
 * Writes Garden's ABI from the build into `src/garden/abi.ts`, typed `as const` so that wagmi and viem check every
 * call and every value read against it.
 *
 * The file is committed, so that a build of the app needs no Foundry: Vercel has none. With `--check` the script
 * writes nothing and fails if the file differs from what the build gives. The package's test runs it, after
 * `pnpm --filter garden build`, so the app cannot drift from the contract it calls.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const artifact = resolve(packageRoot, "../garden/out/Garden.sol/Garden.json");
const target = resolve(packageRoot, "src/garden/abi.ts");

function readAbi(): unknown[] {
  let text: string;
  try {
    text = readFileSync(artifact, "utf8");
  } catch {
    throw new Error(`No build at ${artifact}. Run \`pnpm --filter garden build\` first.`);
  }
  const abi: unknown = JSON.parse(text).abi;
  if (!Array.isArray(abi) || abi.length === 0) throw new Error(`${artifact} holds no ABI.`);
  return abi;
}

const source = `// Garden's ABI, written by \`pnpm --filter app abi\` from packages/garden/out/Garden.sol/Garden.json.
// Do not edit it: build Garden and run the command again. The package's test fails while the two differ.

export const gardenAbi = ${JSON.stringify(readAbi(), null, 2)} as const;
`;

const shown = relative(packageRoot, target);
if (process.argv.includes("--check")) {
  let committed: string | undefined;
  try {
    committed = readFileSync(target, "utf8");
  } catch {
    committed = undefined;
  }
  if (committed !== source) {
    console.error(`${shown} differs from Garden's build. Run \`pnpm --filter app abi\` and commit the result.`);
    process.exit(1);
  }
  console.log(`${shown} matches Garden's build.`);
} else {
  writeFileSync(target, source);
  console.log(`Wrote ${shown} from Garden's build.`);
}
