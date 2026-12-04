import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  formatEther,
  getAddress,
  TransactionNotFoundError,
  TransactionReceiptNotFoundError,
  type Address,
  type Hex,
  type Transaction,
  type TransactionReceipt,
} from "viem";
import { formatDuration, PACKAGE_ROOT, type Connection } from "./chain.ts";
import { gardenAbi, latestDeployment, readParams, sentDeployments, type Deployment, type Params } from "./garden.ts";
import { TEST_STACK_VERSIONS, type HostName } from "./hosts.ts";
import type { RoundState, Step } from "./state.ts";

/**
 * The last line the command writes. Under it the record is written by hand, with what neither the chain nor the logs
 * hold, such as what Etherscan answered, and the command keeps it when it writes the rest again.
 */
const BY_HAND = "<!-- Written by hand below this line. `pnpm --filter garden record` keeps it. -->";

/**
 * Writes `docs/season0-deployment.md` (TASKS.md, T09): the Season 0 Garden, the Garden of the round, and what the
 * round did and checked. Everything above `BY_HAND` comes from the chain, from Foundry's broadcast logs and from the
 * round's state, so it is written again rather than edited. A local round writes beside its state instead, never over
 * the record of Sepolia.
 */
export async function writeRecord(
  connection: Connection,
  state: RoundState | undefined,
  path?: string,
): Promise<string> {
  const target =
    path ??
    (connection.network === "sepolia"
      ? resolve(PACKAGE_ROOT, "../../docs/season0-deployment.md")
      : resolve(PACKAGE_ROOT, ".round/record-local.md"));
  const byHand = handWritten(target);
  const abi = gardenAbi();
  const where = connection.network === "sepolia" ? "Sepolia" : "a local node";
  const lines: string[] = [
    `# Season 0 on ${where}`,
    "",
    "> Written by `pnpm --filter garden record` from the chain, Foundry's broadcast logs and the state of the scripted",
    "> round (`packages/garden/script/round.ts`). Edit by hand only under the line at the end that says so; for the",
    "> rest, run the command again.",
    "",
    "## Garden",
    "",
  ];

  const seasonZero = await deployed(connection, "run");
  if (seasonZero) {
    lines.push(
      "The Garden of Season 0, with the parameters of `RULES.md` §12. It has no owner and cannot be changed",
      "(`SEASON0.md` §2): its deployer keeps no role.",
      "",
      ...(await deployment(connection, seasonZero)),
      "",
      ...parameters(await readParams(connection, seasonZero.address, abi)),
    );
  } else {
    lines.push(
      "Not deployed yet. `forge script script/Deploy.s.sol` deploys it, and `pnpm --filter garden record` writes it here.",
    );
  }

  lines.push("", "## The round", "");
  if (!state?.params) {
    lines.push("Not played yet. `pnpm --filter garden round` plays it on the Garden that `--sig 'round()'` deploys.");
  } else {
    lines.push(...(await round(connection, state, state.params)));
  }

  lines.push("", BY_HAND);
  if (byHand) lines.push("", byHand);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${lines.join("\n")}\n`);
  return target;
}

/** What the record at `path` holds under `BY_HAND`, if anything. */
function handWritten(path: string): string | undefined {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
  const at = text.indexOf(BY_HAND);
  const kept = at < 0 ? "" : text.slice(at + BY_HAND.length).trim();
  return kept === "" ? undefined : kept;
}

async function round(connection: Connection, state: RoundState, params: Params): Promise<string[]> {
  const steps = Object.values(state.steps);
  const complete = state.finishedAt !== undefined;
  const lines: string[] = [
    "A full round played by `packages/garden/script/round.ts` between two accounts made for it, on a Garden deployed",
    "for it: Season 0 with time compressed, so that a rise, a duel whose stakes move and a season's close fit in",
    "under an hour (`script/Deploy.s.sol`, `shortSeason`). After each transaction the script checked what the rules",
    "say must have happened: by decrypting as the owner, by reading the ACL for who may decrypt what, and by asking",
    "Garden to do what it must refuse. The two crystals were forged for the round and shattered at its end, so what",
    "their owners decrypted is written out below.",
    "",
    complete
      ? `Played from ${date(state.startedAt)} to ${date(state.finishedAt)}: every check passed${warned(steps)}.`
      : `**Not complete.** Started ${date(state.startedAt)}; run \`pnpm --filter garden round\` again to go on.`,
    "",
    "### Its Garden",
    "",
  ];

  const known = await deployed(connection, "round");
  if (known && known.address.toLowerCase() === state.garden.toLowerCase()) {
    lines.push(...(await deployment(connection, known)));
  } else {
    lines.push("| | |", "|---|---|", `| Address | ${address(connection, state.garden)} |`);
  }
  lines.push("", ...parameters(params));

  if (state.hosts) {
    const hosts = state.hosts;
    lines.push(
      "",
      "### Zama's host contracts",
      "",
      `As they answered at block ${hosts.block} (\`SEASON0.md\` §6). The test stack is the one \`SEASON0.md\` §2.6 was`,
      "measured on.",
      "",
      "| Contract | Address | Reports | Test stack |",
      "|---|---|---|---|",
    );
    for (const name of Object.keys(hosts.contracts) as HostName[]) {
      const host = hosts.contracts[name];
      lines.push(`| ${name} | ${address(connection, host.address)} | ${host.version} | ${TEST_STACK_VERSIONS[name]} |`);
    }
    lines.push(
      "",
      `- HCU caps: ${group(hosts.hcuPerTxCap)} per transaction and ${group(hosts.hcuDepthCap)} deep` +
        " (`SEASON0.md` §2.3, rule 7).",
      `- HCU cap per block: ${group(hosts.hcuPerBlockCap)}${hosts.hcuPerBlockCap === 2n ** 48n - 1n ? ", its ceiling" : ""}.` +
        ` Garden ${hosts.gardenWhitelisted ? "is" : "is not"} exempt from it.`,
    );
  }

  lines.push("", "### Transactions", "", "| | Step | By | Transaction | Block | Gas |", "|---|---|---|---|---|---|");
  let number = 0;
  for (const step of steps) {
    if (!step.sent) continue;
    number++;
    lines.push(
      `| ${number} | ${step.title} | ${step.by ?? ""} | ${transaction(connection, step.sent.hash)} | ` +
        `${step.sent.block ?? "pending"} | ${step.sent.gasUsed === undefined ? "" : group(step.sent.gasUsed)} |`,
    );
  }

  lines.push("", "### What each step showed", "");
  for (const step of steps) {
    lines.push(`- **${step.title}**${step.done ? "" : " (not finished)"}`);
    for (const note of step.notes) lines.push(`  - ${note}`);
  }
  return lines;
}

/**
 * The latest deployment Foundry recorded for this chain, if its contract is there. Every local node has the same
 * chain id, so a log left by an earlier one names an address that holds nothing on this one.
 */
async function deployed(connection: Connection, entry: "run" | "round"): Promise<Deployment | undefined> {
  const recorded = latestDeployment(connection.chain.id, entry);
  if (!recorded) return undefined;
  const code = await connection.publicClient.getCode({ address: recorded.address });
  return code === undefined || code === "0x" ? undefined : recorded;
}

async function deployment(connection: Connection, garden: Deployment): Promise<string[]> {
  const block = await connection.publicClient.getBlock({ blockNumber: garden.block });
  return [
    "| | |",
    "|---|---|",
    `| Address | ${address(connection, garden.address)} |`,
    `| Deployed | ${transaction(connection, garden.transaction)}, block ${garden.block}, ${date(block.timestamp)} |`,
    `| Deployer | ${address(connection, garden.deployer)} |`,
    ...(await failedAttempts(connection, garden)),
  ];
}

/**
 * The other deployments with the same constructor arguments that Foundry sent, and that the chain reverted: attempts at
 * the same Garden. A transaction that never made it into a block is left out. One that did needs its receipt, which
 * a node that prunes them no longer has after a day or two: the record then stops, rather than leave the attempt out.
 */
async function failedAttempts(connection: Connection, garden: Deployment): Promise<string[]> {
  const client = connection.publicClient;
  const same = JSON.stringify(garden.arguments);
  const failed: { block: bigint; row: string }[] = [];
  for (const sent of sentDeployments(connection.chain.id)) {
    if (sent.transaction === garden.transaction || JSON.stringify(sent.arguments) !== same) continue;
    let mined: Transaction;
    try {
      mined = await client.getTransaction({ hash: sent.transaction });
    } catch (error) {
      if (error instanceof TransactionNotFoundError) continue;
      throw error;
    }
    if (mined.blockNumber === null) continue;
    let receipt: TransactionReceipt;
    try {
      receipt = await client.getTransactionReceipt({ hash: sent.transaction });
    } catch (error) {
      if (!(error instanceof TransactionReceiptNotFoundError)) throw error;
      throw new Error(
        `This node no longer has the receipt of ${sent.transaction}, mined in block ${mined.blockNumber}. ` +
          "Write the record against a node that keeps old receipts, such as an archive endpoint.",
        { cause: error },
      );
    }
    if (receipt.status === "success") continue;
    const block = await client.getBlock({ blockNumber: receipt.blockNumber });
    failed.push({
      block: receipt.blockNumber,
      row:
        `| ${transaction(connection, sent.transaction)} | ${receipt.blockNumber}, ${date(block.timestamp)} | ` +
        `${group(mined.gas)} | ${group(receipt.gasUsed)} |`,
    });
  }
  if (failed.length === 0) return [];
  failed.sort((a, b) => (a.block < b.block ? -1 : a.block > b.block ? 1 : 0));
  return [
    "",
    `${failed.length === 1 ? "One other deployment" : `${failed.length} other deployments`} with the same parameters` +
      " failed on chain (see `SEASON0.md` §6):",
    "",
    "| Transaction | Block | Gas given | Gas used |",
    "|---|---|---|---|",
    ...failed.map((attempt) => attempt.row),
  ];
}

function parameters(params: Params): string[] {
  return [
    "| Parameter | Value |",
    "|---|---|",
    `| Charge | ${formatEther(params.charge)} ETH |`,
    `| MANA flow | ${group(params.manaPerDay)} MANA per crystal per day, one every ${formatDuration(params.secondsPerMana)} |`,
    `| Level cost | ${params.levelCost} × L² MANA, from level L to L + 1 |`,
    `| Maximum level | ${params.maxLevel} |`,
    `| Stake | From ${params.minStake} to ${params.maxStake} MANA |`,
    `| Lobby timeout | ${formatDuration(params.lobbyTimeout)} |`,
    `| Season length | ${formatDuration(params.seasonLength)} |`,
    `| Season close delay | ${formatDuration(params.seasonCloseDelay)} |`,
    `| Prize split | ${params.shares.join("% / ")}% |`,
    `| Season 1 began | ${date(params.genesis)} |`,
  ];
}

/** What to add to "every check passed" when a step noted that the round did not show all it set out to. */
function warned(steps: Step[]): string {
  const count = steps.flatMap((step) => step.notes).filter((note) => note.startsWith("WARNING")).length;
  return count === 0 ? "" : `, with ${count === 1 ? "a warning" : `${count} warnings`} below`;
}

/** An address as it is usually written, with its checksum: Foundry's logs have it in lower case. */
function address(connection: Connection, value: Address): string {
  const checksummed = getAddress(value);
  return connection.explorer
    ? `[\`${checksummed}\`](${connection.explorer}/address/${checksummed})`
    : `\`${checksummed}\``;
}

function transaction(connection: Connection, hash: Hex): string {
  return connection.explorer
    ? `[\`${hash.slice(0, 10)}…${hash.slice(-8)}\`](${connection.explorer}/tx/${hash})`
    : `\`${hash}\``;
}

/** A chain time, in UTC to the minute. */
function date(seconds: bigint | undefined): string {
  if (seconds === undefined) return "an unknown time";
  return `${new Date(Number(seconds) * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** A number with its thousands apart, as `SEASON0.md` writes HCU and gas. */
function group(value: bigint): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
