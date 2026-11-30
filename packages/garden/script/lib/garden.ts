import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Abi, Address, Hex } from "viem";
import { PACKAGE_ROOT, type Connection } from "./chain.ts";

/** Garden's parameters, as its deployment fixed them (RULES.md §12). */
export interface Params {
  charge: bigint;
  manaPerDay: bigint;
  secondsPerMana: bigint;
  seasonLength: bigint;
  levelCost: bigint;
  maxLevel: bigint;
  minStake: bigint;
  maxStake: bigint;
  lobbyTimeout: bigint;
  seasonCloseDelay: bigint;
  /** The percent of a closed season's centre that its first, second and third crystals take. */
  shares: [bigint, bigint, bigint];
  /** The deployment time, when season 1 starts. */
  genesis: bigint;
}

/** A deployment that Foundry broadcast and recorded under `broadcast/`. */
export interface Deployment {
  address: Address;
  transaction: Hex;
  block: bigint;
  deployer: Address;
}

/** Garden's ABI, from the build: functions, events and the errors a revert is decoded with. */
export function gardenAbi(): Abi {
  const artifact = resolve(PACKAGE_ROOT, "out/Garden.sol/Garden.json");
  try {
    return JSON.parse(readFileSync(artifact, "utf8")).abi as Abi;
  } catch {
    throw new Error(`No build at ${artifact}. Run \`pnpm --filter garden build\` first.`);
  }
}

/**
 * The latest Garden that `script/Deploy.s.sol` deployed on this chain: `run` for Season 0, `round` for the Garden of
 * the round. Foundry names its log after the function it ran. Undefined when there is none.
 */
export function latestDeployment(chainId: number, entry: "run" | "round"): Deployment | undefined {
  const log = resolve(PACKAGE_ROOT, `broadcast/Deploy.s.sol/${chainId}/${entry}-latest.json`);
  let broadcast: {
    transactions: { hash: Hex; transactionType: string; contractName: string; contractAddress: Address }[];
    receipts: { transactionHash: Hex; blockNumber: Hex; from: Address; status: Hex }[];
  };
  try {
    broadcast = JSON.parse(readFileSync(log, "utf8"));
  } catch {
    return undefined;
  }
  const creation = broadcast.transactions.find((tx) => tx.transactionType === "CREATE" && tx.contractName === "Garden");
  const receipt = broadcast.receipts.find((r) => r.transactionHash === creation?.hash);
  // A broadcast that was interrupted has a transaction and no receipt: not a deployment to play on.
  if (!creation || !receipt || BigInt(receipt.status) !== 1n) return undefined;
  return {
    address: creation.contractAddress,
    transaction: creation.hash,
    block: BigInt(receipt.blockNumber),
    deployer: receipt.from,
  };
}

/** Reads the parameters of the Garden at `garden`, and fails if no contract is there. */
export async function readParams(connection: Connection, garden: Address, abi: Abi): Promise<Params> {
  const code = await connection.publicClient.getCode({ address: garden });
  if (code === undefined || code === "0x")
    throw new Error(`${garden} is not a contract on chain ${connection.chain.id}.`);
  const read = async (functionName: string) =>
    BigInt((await connection.publicClient.readContract({ address: garden, abi, functionName })) as bigint | number);
  return {
    charge: await read("CHARGE"),
    manaPerDay: await read("MANA_PER_DAY"),
    secondsPerMana: await read("SECONDS_PER_MANA"),
    seasonLength: await read("SEASON_LENGTH"),
    levelCost: await read("LEVEL_COST"),
    maxLevel: await read("MAX_LEVEL"),
    minStake: await read("MIN_STAKE"),
    maxStake: await read("MAX_STAKE"),
    lobbyTimeout: await read("LOBBY_TIMEOUT"),
    seasonCloseDelay: await read("SEASON_CLOSE_DELAY"),
    shares: [await read("FIRST_SHARE"), await read("SECOND_SHARE"), await read("THIRD_SHARE")],
    genesis: await read("GENESIS"),
  };
}
