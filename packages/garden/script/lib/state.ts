import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Address, Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import type { Params } from "./garden.ts";
import type { Hosts } from "./hosts.ts";

/** A transaction the round sent, as the record shows it. */
export interface Sent {
  hash: Hex;
  from: Address;
  /**
   * The signed transaction, kept until it is mined: a round that is taken up again sends these same bytes, so the
   * node sees one transaction however often it is told of it.
   */
  raw?: Hex;
  block?: bigint;
  gasUsed?: bigint;
}

/** One step of the round: at most one transaction to Garden, and what it was checked to have done. */
export interface Step {
  title: string;
  /** The player who sent the transaction. */
  by?: string;
  sent?: Sent;
  /**
   * What the step worked out before its transaction and must not work out twice if it is interrupted: an encrypted
   * choice is good for one use, and a balance read before a transfer cannot be read again after it.
   */
  kept?: unknown;
  notes: string[];
  done: boolean;
}

/** What the round knows about one of its two crystals, in the clear. Only its owners ever read these on chain. */
export interface CrystalFacts {
  id: bigint;
  /** The time of the block it was forged in, where its accrual starts. */
  forgedAt: bigint;
  element: bigint;
  level: bigint;
  /** Everything but accrual that has moved its balance: costs and stakes paid, stakes and prizes won. */
  moved: bigint;
}

/**
 * Everything a round has done, saved after every step so that a round interrupted on Sepolia picks up where it
 * stopped. It holds the round's two throwaway keys, so it stays out of git and is readable by its owner only.
 */
export interface RoundState {
  note: string;
  chainId: number;
  garden: Address;
  /** Made for this round and worth nothing after it: they hold testnet ETH only while it runs. */
  keys: { alice: Hex; bob: Hex };
  /** ETH that Garden's address held on top of its charges when the round began (SEASON0.md §2.1). */
  extra?: bigint;
  params?: Params;
  hosts?: Hosts;
  startedAt?: bigint;
  finishedAt?: bigint;
  steps: Record<string, Step>;
  crystals: { a?: CrystalFacts; b?: CrystalFacts };
  stake?: bigint;
  firstLobby?: bigint;
  lobby?: bigint;
  duel?: bigint;
  season?: bigint;
  creatorWon?: boolean;
  /** What each season's centre holds, by this round's own count. Nobody can decrypt a pot (RULES.md §8). */
  pots: Record<string, bigint>;
}

export function loadState(path: string, chainId: number, garden: Address): RoundState {
  if (existsSync(path)) {
    const state = JSON.parse(readFileSync(path, "utf8"), revive) as RoundState;
    if (state.chainId !== chainId || state.garden.toLowerCase() !== garden.toLowerCase()) {
      throw new Error(`${path} belongs to another Garden (${state.garden} on chain ${state.chainId}).`);
    }
    return state;
  }
  return {
    note: "State of Atlantysm's scripted round. Holds two throwaway keys: never commit it.",
    chainId,
    garden,
    keys: { alice: generatePrivateKey(), bob: generatePrivateKey() },
    steps: {},
    crystals: {},
    pots: {},
  };
}

/**
 * Keeps a second run away from a state that a first one is still playing: two of them would send the same step
 * twice and write over each other. Returns what releases the state. A lock left by a run that was killed names a
 * process that is gone, and is taken over.
 */
export function lockState(path: string): () => void {
  const lock = `${path}.lock`;
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, "utf8"));
    if (Number.isInteger(pid) && pid > 0 && isRunning(pid)) {
      throw new Error(`The round is already being played by process ${pid}. Wait for it, or stop it first.`);
    }
  }
  writeFileSync(lock, String(process.pid));
  return () => rmSync(lock, { force: true });
}

function isRunning(pid: number): boolean {
  try {
    // Signal 0 sends nothing: it only asks whether the process is there.
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Written beside the state and moved over it, so that a round stopped in the middle of a save still has the state it
 * had before: the file is the only copy of the round's two keys.
 */
export function saveState(path: string, state: RoundState): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.next`;
  writeFileSync(next, `${JSON.stringify(state, replace, 2)}\n`, { mode: 0o600 });
  renameSync(next, path);
}

/** JSON has no bigint: they are written as digits followed by `n`, which nothing else in a state looks like. */
function replace(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? `${value}n` : value;
}

function revive(_key: string, value: unknown): unknown {
  return typeof value === "string" && /^-?\d+n$/.test(value) ? BigInt(value.slice(0, -1)) : value;
}
