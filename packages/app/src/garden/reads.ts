import { keepPreviousData, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type { Address, Hex } from "viem";
import { getContractEvents } from "viem/actions";
import { useConfig, type Config } from "wagmi";
import { getBlock, getBlockNumber, readContract, readContracts } from "wagmi/actions";
import { appChain, local } from "../chain";
import { gardenAddress } from "../env";
import { revertName } from "../format";
import { gardenAbi } from "./abi";
import { seasonStart, type SeasonParams } from "./seasons";

/**
 * Garden's public state, read through the app's own endpoint with the views of SEASON0.md §2.4. There is no indexer
 * in Season 0 (SEASON0.md §4), so the player's crystals come from `crystalsOf`, page by page.
 *
 * Every key starts with the chain and Garden's address, so that nothing read from one Garden is ever shown for another.
 */
const scope = ["garden", appChain.id, gardenAddress ?? "none"] as const;

export const gardenKeys = {
  params: [...scope, "params"] as const,
  crystals: (owner: Address | undefined) => [...scope, "crystalsOf", owner ?? "none"] as const,
  crystal: (tokenId: bigint) => [...scope, "crystalOf", tokenId.toString()] as const,
  lobbies: [...scope, "openLobbies"] as const,
  duels: [...scope, "duels"] as const,
  results: (duelIds: readonly bigint[]) => [...scope, "results", duelIds.join(",")] as const,
  time: [...scope, "time"] as const,
  world: [...scope, "world"] as const,
  /**
   * Everything read about the seasons, the rankings and the scores alike: one floor covers them all (`readFromBlock`),
   * and one invalidation reads them all again.
   */
  seasons: [...scope, "seasons"] as const,
  /** Every season's ranking: one list, whichever season is in progress (`useSeasons`). */
  rankings: [...scope, "seasons", "rankings"] as const,
  scores: (season: bigint, tokenIds: readonly bigint[]) =>
    [...scope, "seasons", "scores", season.toString(), tokenIds.join(",")] as const,
};

/**
 * The parameters a page states, read from Garden rather than written in the copy (DESIGN.md §8): another deployment
 * may change them. They are immutable, so they are read once. Times are in seconds, as Garden counts them; the three
 * its calendar is made of are `SeasonParams` (seasons.ts).
 */
export interface GardenParams extends SeasonParams {
  charge: bigint;
  manaPerDay: bigint;
  levelCost: bigint;
  maxLevel: number;
  /** An Arena stake is from `minStake` to `maxStake` MANA, both included (RULES.md §7). */
  minStake: bigint;
  maxStake: bigint;
  /** How long after opening a lobby nobody joined its creator can cancel it. */
  lobbyTimeout: bigint;
  /** The percent of a closed season's centre that its first, second and third crystals take (RULES.md §8). */
  prizeShares: readonly [first: number, second: number, third: number];
}

export function useGardenParams() {
  const config = useConfig();
  return useQuery({
    queryKey: gardenKeys.params,
    enabled: gardenAddress !== undefined,
    staleTime: Infinity,
    queryFn: async (): Promise<GardenParams> => {
      const garden = { address: gardenAddress!, abi: gardenAbi, chainId: appChain.id } as const;
      // One multicall where the chain has Multicall3, as Sepolia does; one call each on a local node, which has none.
      const [
        charge,
        manaPerDay,
        levelCost,
        maxLevel,
        minStake,
        maxStake,
        lobbyTimeout,
        genesis,
        seasonLength,
        seasonCloseDelay,
        firstShare,
        secondShare,
        thirdShare,
      ] = await readContracts(config, {
        allowFailure: false,
        contracts: [
          { ...garden, functionName: "CHARGE" },
          { ...garden, functionName: "MANA_PER_DAY" },
          { ...garden, functionName: "LEVEL_COST" },
          { ...garden, functionName: "MAX_LEVEL" },
          { ...garden, functionName: "MIN_STAKE" },
          { ...garden, functionName: "MAX_STAKE" },
          { ...garden, functionName: "LOBBY_TIMEOUT" },
          { ...garden, functionName: "GENESIS" },
          { ...garden, functionName: "SEASON_LENGTH" },
          { ...garden, functionName: "SEASON_CLOSE_DELAY" },
          { ...garden, functionName: "FIRST_SHARE" },
          { ...garden, functionName: "SECOND_SHARE" },
          { ...garden, functionName: "THIRD_SHARE" },
        ],
      });
      return {
        charge,
        manaPerDay,
        levelCost,
        maxLevel,
        minStake,
        maxStake,
        lobbyTimeout,
        genesis,
        seasonLength,
        seasonCloseDelay,
        prizeShares: [firstShare, secondShare, thirdShare],
      };
    },
  });
}

/**
 * The chain's time: the timestamp of the latest block, read every 20 seconds. Garden judges every deadline by its
 * blocks' time, not by the player's clock, which may be off, and which a local node moved through time does not follow.
 *
 * It never steps back. The endpoint's nodes may be a block or two apart (below), and an answer from one behind the
 * last would turn a season back, or take a close away, until the next read: the latest time seen stands.
 */
export function useChainTime() {
  const config = useConfig();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: gardenKeys.time,
    enabled: gardenAddress !== undefined,
    refetchInterval: 20_000,
    retry,
    queryFn: async (): Promise<bigint> => {
      const block = await getBlock(config, { chainId: appChain.id });
      const seen = queryClient.getQueryData<bigint>(gardenKeys.time);
      return seen !== undefined && seen > block.timestamp ? seen : block.timestamp;
    },
  });
}

/**
 * How many ids one call of `crystalsOf` scans. The view looks at every id of the page whoever owns it, a storage read
 * each, so a page of 1,000 stays far below what a node lets an `eth_call` spend.
 */
const PAGE = 1_000n;

/**
 * The block a read must not be older than, by query, from the receipts of the player's own writes. The app's endpoint
 * may be load-balanced over nodes a block or two apart (Sepolia's public one is), so a read just after a receipt can
 * come from a node that has not seen it yet: a new crystal would not exist, an attunement would not have happened. A
 * query with a floor reads at the endpoint's head, and only once that head has reached the floor. The floors are public
 * block numbers, kept for the page's life.
 */
const floors = new Map<string, bigint>();

const floorKey = (queryKey: readonly unknown[]) => queryKey.map(String).join("/");

/** From now on, `queryKey` is read at `block` or later. */
export function readFromBlock(queryKey: readonly unknown[], block: bigint): void {
  const key = floorKey(queryKey);
  const floor = floors.get(key);
  if (floor === undefined || block > floor) floors.set(key, block);
}

/** The endpoint has not reached a receipt's block yet. Asked again, it will. */
class BehindError extends Error {
  override name = "BehindError";
  constructor(head: bigint, floor: bigint) {
    super(`il nodo è al blocco ${head}, prima del ${floor}`);
  }
}

/**
 * The block to read `queryKey` at: undefined for the latest, when the query has no floor; otherwise the endpoint's
 * head, once it has reached the floor. A node behind that head answers the read with an error, and the query asks
 * again (`retry`, below).
 *
 * A read of several values must be given that block beside its calls: `readContracts` passes the `blockNumber` of its
 * own parameters to the multicall, or to each call where the chain has no Multicall3, and ignores one written inside a
 * call. Left inside, the read would go to the latest block of whichever node answers, floor or not.
 */
async function readBlock(config: Config, queryKey: readonly unknown[]): Promise<bigint | undefined> {
  const floor = floors.get(floorKey(queryKey));
  if (floor === undefined) return undefined;
  const head = await getBlockNumber(config, { chainId: appChain.id, cacheTime: 0 });
  if (head < floor) throw new BehindError(head, floor);
  return head;
}

/**
 * How often a read is tried again: Garden's own refusals once (they do not change by asking), anything else, such as a
 * node behind the floor, up to six times, the last about a minute after the first.
 */
function retry(failures: number, error: Error): boolean {
  return failures < (revertName(error) ? 1 : 6);
}

/** The ids of the crystals `owner` holds, lowest first. */
export function useMyCrystals(owner: Address | undefined) {
  const config = useConfig();
  return useQuery({
    queryKey: gardenKeys.crystals(owner),
    enabled: gardenAddress !== undefined && owner !== undefined,
    retry,
    queryFn: async (): Promise<bigint[]> => {
      const blockNumber = await readBlock(config, gardenKeys.crystals(owner));
      const garden = { address: gardenAddress!, abi: gardenAbi, chainId: appChain.id, blockNumber } as const;
      const held = await readContract(config, { ...garden, functionName: "balanceOf", args: [owner!] });
      const ids: bigint[] = [];
      // A cursor of 0 starts from the first id; a next cursor of 0 means no id is left. Once every crystal the
      // account holds is found, the later pages hold none of its crystals.
      let cursor = 0n;
      do {
        const [page, next] = await readContract(config, {
          ...garden,
          functionName: "crystalsOf",
          args: [owner!, cursor, PAGE],
        });
        ids.push(...page);
        cursor = next;
      } while (cursor !== 0n && BigInt(ids.length) < held);
      return ids;
    },
  });
}

/** A crystal's public fields and the handles of its three secrets (`crystalOf`). */
export interface CrystalState {
  tokenId: bigint;
  owner: Address;
  handles: { element: Hex; level: Hex; mana: Hex };
  /** The MANA accrued since the last credit, as of the block the read was made in. */
  pendingMana: bigint;
  /** The lobby the crystal waits in, 0 when none. */
  openLobby: bigint;
  wins: number;
  losses: number;
}

/** How one crystal is read: by its card every minute, and on demand (`useRefreshCrystal`). */
function crystalQuery(config: Config, tokenId: bigint) {
  return {
    queryKey: gardenKeys.crystal(tokenId),
    retry,
    queryFn: async (): Promise<CrystalState> => {
      const blockNumber = await readBlock(config, gardenKeys.crystal(tokenId));
      const view = await readContract(config, {
        address: gardenAddress!,
        abi: gardenAbi,
        chainId: appChain.id,
        functionName: "crystalOf",
        args: [tokenId],
        blockNumber,
      });
      return {
        tokenId,
        owner: view.owner,
        handles: { element: view.element, level: view.level, mana: view.mana },
        pendingMana: view.pendingMana,
        openLobby: view.openLobby,
        wins: view.wins,
        losses: view.losses,
      };
    },
  };
}

/**
 * One crystal, read again every minute: its MANA grows by the hour, and an action elsewhere (a duel, a season's close)
 * gives it new handles. A crystal shattered meanwhile fails with `ERC721NonexistentToken`.
 */
export function useCrystal(tokenId: bigint) {
  const config = useConfig();
  return useQuery({ ...crystalQuery(config, tokenId), enabled: gardenAddress !== undefined, refetchInterval: 60_000 });
}

/**
 * Writes what a receipt says into the list of the player's crystals: a crystal forged joins it, a crystal shattered
 * leaves it. Every later read of the list, of a forged crystal and of the Monolith's figures, which count the live
 * crystals, comes from the receipt's block or after it.
 */
export function useListUpdates() {
  const queryClient = useQueryClient();
  const set = async (owner: Address, block: bigint, change: (ids: bigint[]) => bigint[]) => {
    const queryKey = gardenKeys.crystals(owner);
    readFromBlock(queryKey, block);
    readFromBlock(gardenKeys.world, block);
    void queryClient.invalidateQueries({ queryKey: gardenKeys.world, exact: true });
    // A read of the list already under way would land after this write, with the list as it was before the receipt.
    await queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData<bigint[]>(queryKey, (ids) => (ids ? change(ids) : ids));
    // Then read it again, now from the receipt's block on: the cancelled read is not resumed by itself, and a list not
    // read yet has nothing to write into.
    void queryClient.invalidateQueries({ queryKey, exact: true });
  };
  return {
    forged: (owner: Address, tokenId: bigint, block: bigint) => {
      readFromBlock(gardenKeys.crystal(tokenId), block);
      return set(owner, block, (ids) =>
        ids.includes(tokenId) ? ids : [...ids, tokenId].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      );
    },
    shattered: (owner: Address, tokenId: bigint, block: bigint) => {
      queryClient.removeQueries({ queryKey: gardenKeys.crystal(tokenId), exact: true });
      return set(owner, block, (ids) => ids.filter((id) => id !== tokenId));
    },
  };
}

/**
 * Reads a crystal again now, at its floor or later, and returns what it holds. Fails if the read fails: an old copy is
 * never handed back as a new one.
 */
export function useRefreshCrystal() {
  const config = useConfig();
  const queryClient = useQueryClient();
  return async (tokenId: bigint): Promise<CrystalState> => {
    // A read already under way may have started before the latest floor, and `fetchQuery` would hand back its answer.
    await queryClient.cancelQueries({ queryKey: gardenKeys.crystal(tokenId), exact: true });
    return queryClient.fetchQuery({ ...crystalQuery(config, tokenId), staleTime: 0 });
  };
}

/**
 * Several crystals at once, each read as `useCrystal` reads it and kept under the same key: the Arena's choice of a
 * crystal and the crystal's own card share one read.
 */
export function useCrystals(ids: readonly bigint[]) {
  const config = useConfig();
  return useQueries({
    queries: ids.map((tokenId) => ({
      ...crystalQuery(config, tokenId),
      enabled: gardenAddress !== undefined,
      refetchInterval: 60_000,
    })),
  });
}

// ── The Arena ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** An open lobby (`lobbyOf`), with what anyone can read of the crystal waiting in it (`crystalOf`). */
export interface OpenLobby {
  id: bigint;
  crystal: bigint;
  stake: bigint;
  /** When it opened, in seconds. Its creator can cancel it from `openedAt + LOBBY_TIMEOUT`. */
  openedAt: bigint;
  /** The crystal's owner, who opened the lobby: a crystal waiting in a lobby cannot change hands. */
  owner: Address;
  /** The handle of the crystal's element, which never changes: a page shows it to whoever has decrypted it. */
  element: Hex;
  wins: number;
  losses: number;
}

/** `LobbyStatus.Open` in `Garden.sol`. */
const OPEN = 1;

/**
 * The open lobbies, oldest first, read again every 20 seconds: anyone may open, join or cancel one meanwhile. The
 * reads are made one after the other, possibly on different blocks, so a lobby closed between them is left out.
 */
export function useOpenLobbies() {
  const config = useConfig();
  return useQuery({
    queryKey: gardenKeys.lobbies,
    enabled: gardenAddress !== undefined,
    refetchInterval: 20_000,
    retry,
    queryFn: async (): Promise<OpenLobby[]> => {
      const blockNumber = await readBlock(config, gardenKeys.lobbies);
      const garden = { address: gardenAddress!, abi: gardenAbi, chainId: appChain.id } as const;
      const ids: bigint[] = [];
      let cursor = 0n;
      do {
        const [page, next] = await readContract(config, {
          ...garden,
          blockNumber,
          functionName: "openLobbies",
          args: [cursor, PAGE],
        });
        ids.push(...page);
        cursor = next;
      } while (cursor !== 0n);
      if (ids.length === 0) return [];

      const lobbies = await readContracts(config, {
        allowFailure: false,
        blockNumber,
        contracts: ids.map((id) => ({ ...garden, functionName: "lobbyOf", args: [id] }) as const),
      });
      const open = ids
        .map((id, index) => ({ id, lobby: lobbies[index]! }))
        .filter(({ lobby }) => lobby.status === OPEN);
      // A crystal that has left its lobby since may have been shattered too: Garden answers that it does not exist, and
      // the lobby is left out. Any other failure, such as a node that does not have the block yet, fails the whole read,
      // which is made again (`retry`): taken for an answer, it would leave the list shorter than it is.
      const crystals = await readContracts(config, {
        allowFailure: true,
        blockNumber,
        contracts: open.map(({ lobby }) => ({ ...garden, functionName: "crystalOf", args: [lobby.crystal] }) as const),
      });
      return open.flatMap(({ id, lobby }, index) => {
        const read = crystals[index];
        if (read?.status !== "success") {
          if (read && revertName(read.error) === "ERC721NonexistentToken") return [];
          throw read?.error ?? new Error(`il cristallo n. ${lobby.crystal} non si è potuto leggere`);
        }
        const crystal = read.result;
        return [
          {
            id,
            crystal: lobby.crystal,
            stake: lobby.stake,
            openedAt: lobby.openedAt,
            owner: crystal.owner,
            element: crystal.element,
            wins: crystal.wins,
            losses: crystal.losses,
          },
        ];
      });
    },
  });
}

/** A duel (`duelOf`): its two crystals, the season it was fought in, the stake, and whether its result is published. */
export interface DuelState {
  id: bigint;
  creatorCrystal: bigint;
  challengerCrystal: bigint;
  season: bigint;
  stake: bigint;
  published: boolean;
}

/**
 * Every duel, by id, read again every 20 seconds. Season 0 has no indexer (SEASON0.md §4), and a player's duels are
 * found among them: a page shows those of the player's crystals, and the ones still waiting for their result, which
 * anyone may publish.
 *
 * Without a floor, `lastDuelId` and the duels may be read on two nodes a block apart, and a node behind answers a duel
 * it has not seen with zeros. A fought duel always has a season, from 1, so one without is left out until the next read.
 */
export function useDuels() {
  const config = useConfig();
  return useQuery({
    queryKey: gardenKeys.duels,
    enabled: gardenAddress !== undefined,
    refetchInterval: 20_000,
    retry,
    queryFn: async (): Promise<DuelState[]> => {
      const blockNumber = await readBlock(config, gardenKeys.duels);
      const garden = { address: gardenAddress!, abi: gardenAbi, chainId: appChain.id } as const;
      const last = await readContract(config, { ...garden, blockNumber, functionName: "lastDuelId" });
      const ids = Array.from({ length: Number(last) }, (_, index) => BigInt(index + 1));
      if (ids.length === 0) return [];
      const duels = await readContracts(config, {
        allowFailure: false,
        blockNumber,
        contracts: ids.map((id) => ({ ...garden, functionName: "duelOf", args: [id] }) as const),
      });
      return ids.flatMap((id, index) => {
        const duel = duels[index]!;
        if (duel.season === 0n) return [];
        return [
          {
            id,
            creatorCrystal: duel.creatorCrystal,
            challengerCrystal: duel.challengerCrystal,
            season: duel.season,
            stake: duel.stake,
            published: duel.published,
          },
        ];
      });
    },
  });
}

/**
 * One duel and the handle of its outcome, read now, at the floor of the duels or later. A node that has not seen the
 * duel yet answers it with zeros, and no season: it is asked again for about ten seconds before the read fails.
 */
export async function readDuel(config: Config, duelId: bigint) {
  for (let attempt = 0; ; attempt++) {
    const blockNumber = await readBlock(config, gardenKeys.duels);
    const duel = await readContract(config, {
      address: gardenAddress!,
      abi: gardenAbi,
      chainId: appChain.id,
      functionName: "duelOf",
      args: [duelId],
      blockNumber,
    });
    if (duel.season !== 0n) return duel;
    if (attempt >= 4) throw new Error(`il nodo non mostra ancora il duello n. ${duelId}`);
    await new Promise((resolve) => setTimeout(resolve, 2_500));
  }
}

/** Who won a published duel and who lost: `DuelPublished`, which nothing changes once it is emitted. */
export interface DuelResult {
  winner: bigint;
  loser: bigint;
}

/**
 * The results found so far, by Garden and duel. A duel is published once and for all (`AlreadyPublished`), so a result
 * is never read twice. Public, like everything a duel reveals.
 */
const results = new Map<string, DuelResult>();
const resultKey = (duelId: bigint) => `${scope.join("/")}/${duelId}`;

/** A result read from a receipt: the page that published it knows it before any read. */
export function rememberResult(duelId: bigint, result: DuelResult): void {
  results.set(resultKey(duelId), result);
}

/**
 * The widest range of blocks one `eth_getLogs` asks for. Sepolia's public endpoint refuses 50,000 blocks, and many
 * providers stop at 10,000. Season 0 lasts a few weeks of 7,200 blocks a day, so a few requests cover it.
 */
const LOG_RANGE = 10_000n;

/** At most one block per 12-second slot, on Sepolia as on Ethereum since the merge. */
const SLOT_SECONDS = 12n;

/**
 * A block no later than the first one at or after `time`, found from the latest block without asking for another. On
 * Sepolia a block comes at most once per slot, so the blocks between `time` and the head are at most the seconds
 * between them over 12. A local node mines a block per transaction, many in a second, so there the search starts at 0.
 */
function blockBefore(head: { number: bigint; timestamp: bigint }, time: bigint): bigint {
  if (local) return 0n;
  if (time >= head.timestamp) return head.number;
  const back = (head.timestamp - time + SLOT_SECONDS - 1n) / SLOT_SECONDS;
  return back >= head.number ? 0n : head.number - back;
}

/** The results of published duels found so far, and the ids whose event the endpoint does not show yet. */
export interface DuelResults {
  found: ReadonlyMap<bigint, DuelResult>;
  missing: readonly bigint[];
}

/**
 * The results of published duels, by id. Garden keeps no winner in `duelOf`: the result is in the `DuelPublished` event
 * its publication emitted, which is looked for from the start of the duel's season, when it was fought at the earliest.
 * - A result already found is never asked for again, and a new set of duels shows the results of the previous one while
 *   it is read (`keepPreviousData`), so a duel published elsewhere does not blank the others.
 * - A duel whose event the endpoint does not show yet (a node behind the one that read it as published) is left
 *   `missing`, and asked for again every ten seconds, while the others are shown.
 * - A request that fails fails the read, which is tried again (`retry`).
 */
export function useDuelResults(duels: readonly DuelState[], params: GardenParams | undefined) {
  const config = useConfig();
  const ids = duels.map((duel) => duel.id);
  return useQuery({
    queryKey: gardenKeys.results(ids),
    enabled: gardenAddress !== undefined && params !== undefined && ids.length > 0,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    refetchInterval: (query) => ((query.state.data?.missing.length ?? 0) > 0 ? 10_000 : false),
    retry,
    queryFn: async (): Promise<DuelResults> => {
      const missing = duels.filter((duel) => !results.has(resultKey(duel.id)));
      if (missing.length > 0) {
        const head = await getBlock(config, { chainId: appChain.id });
        const earliest = missing.reduce(
          (time, duel) => (seasonStart(params!, duel.season) < time ? seasonStart(params!, duel.season) : time),
          head.timestamp,
        );
        const ranges: [bigint, bigint][] = [];
        for (let from = blockBefore(head, earliest); from <= head.number; from += LOG_RANGE) {
          ranges.push([from, from + LOG_RANGE - 1n < head.number ? from + LOG_RANGE - 1n : head.number]);
        }
        const client = config.getClient({ chainId: appChain.id });
        const logs = await Promise.all(
          ranges.map(([fromBlock, toBlock]) =>
            getContractEvents(client, {
              address: gardenAddress!,
              abi: gardenAbi,
              eventName: "DuelPublished",
              args: { duelId: missing.map((duel) => duel.id) },
              fromBlock,
              toBlock,
              strict: true,
            }),
          ),
        );
        for (const log of logs.flat()) {
          rememberResult(log.args.duelId, { winner: log.args.winner, loser: log.args.loser });
        }
      }
      const found = new Map<bigint, DuelResult>();
      for (const id of ids) {
        const result = results.get(resultKey(id));
        if (result) found.set(id, result);
      }
      return { found, missing: ids.filter((id) => !found.has(id)) };
    },
  });
}

/**
 * Writes what an Arena receipt says into the page at once, as `useListUpdates` does for the crystals: a lobby opened,
 * cancelled or fought, a duel fought or published, and the lobby each crystal now waits in. Then every list it changed,
 * and every crystal whose handles it changed, is read again from the receipt's block on.
 */
export function useArenaUpdates() {
  const queryClient = useQueryClient();

  async function settle(
    block: bigint,
    crystals: readonly (readonly [tokenId: bigint, openLobby: bigint | undefined])[],
    change: { lobbies?: (lobbies: OpenLobby[]) => OpenLobby[]; duels?: (duels: DuelState[]) => DuelState[] },
  ): Promise<void> {
    readFromBlock(gardenKeys.lobbies, block);
    readFromBlock(gardenKeys.duels, block);
    for (const [tokenId] of crystals) readFromBlock(gardenKeys.crystal(tokenId), block);
    // A read under way would land after the changes below, with the state from before the receipt.
    await Promise.all([
      queryClient.cancelQueries({ queryKey: gardenKeys.lobbies, exact: true }),
      queryClient.cancelQueries({ queryKey: gardenKeys.duels, exact: true }),
      ...crystals.map(([tokenId]) => queryClient.cancelQueries({ queryKey: gardenKeys.crystal(tokenId), exact: true })),
    ]);
    if (change.lobbies) queryClient.setQueryData<OpenLobby[]>(gardenKeys.lobbies, (now) => now && change.lobbies!(now));
    if (change.duels) queryClient.setQueryData<DuelState[]>(gardenKeys.duels, (now) => now && change.duels!(now));
    // Where the crystal waits is public and settled by the receipt; its new handles come with the next read.
    for (const [tokenId, openLobby] of crystals) {
      if (openLobby === undefined) continue;
      queryClient.setQueryData<CrystalState>(gardenKeys.crystal(tokenId), (now) => now && { ...now, openLobby });
    }
    void queryClient.invalidateQueries({ queryKey: gardenKeys.lobbies, exact: true });
    void queryClient.invalidateQueries({ queryKey: gardenKeys.duels, exact: true });
    for (const [tokenId] of crystals) {
      void queryClient.invalidateQueries({ queryKey: gardenKeys.crystal(tokenId), exact: true });
    }
  }

  return {
    /** A lobby opened: the crystal waits in it, and the stake left its MANA if it covered it. */
    opened: (block: bigint, tokenId: bigint, lobbyId: bigint | undefined) => settle(block, [[tokenId, lobbyId]], {}),
    /** A lobby cancelled: the crystal is free, with its stake back if it had put it up. */
    cancelled: (block: bigint, lobbyId: bigint, tokenId: bigint) =>
      settle(block, [[tokenId, 0n]], { lobbies: (lobbies) => lobbies.filter((lobby) => lobby.id !== lobbyId) }),
    /** A lobby joined: the duel is fought, the creator's crystal is free, and both crystals' MANA has new handles. */
    fought: (block: bigint, lobbyId: bigint, duel: DuelState) =>
      settle(
        block,
        [
          [duel.creatorCrystal, 0n],
          [duel.challengerCrystal, undefined],
        ],
        {
          lobbies: (lobbies) => lobbies.filter((lobby) => lobby.id !== lobbyId),
          duels: (duels) => (duels.some((known) => known.id === duel.id) ? duels : [...duels, duel]),
        },
      ),
    /**
     * A result published: the duel is settled, its result known from the receipt, and both crystals' records grew. If
     * it came in time it counts for its season too, so the rankings and the scores are read from its block on.
     */
    published: (block: bigint, duelId: bigint, result: DuelResult) => {
      rememberResult(duelId, result);
      readFromBlock(gardenKeys.seasons, block);
      void queryClient.invalidateQueries({ queryKey: gardenKeys.seasons });
      return settle(
        block,
        [
          [result.winner, undefined],
          [result.loser, undefined],
        ],
        {
          duels: (duels) => duels.map((duel) => (duel.id === duelId ? { ...duel, published: true } : duel)),
        },
      );
    },
  };
}

// ── The Monolith and the seasons ───────────────────────────────────────────────────────────────────────────────────

/** The Monolith's figures (SEASON0.md §4): the crystals alive now, and how many were ever forged. */
export interface World {
  /** `totalSupply`. Garden holds one charge for each. */
  live: bigint;
  /** `lastTokenId`: ids start at 1 and are never used again. */
  forged: bigint;
}

/** The figures of the home view, read again every minute: they change when anyone forges or shatters a crystal. */
export function useWorld() {
  const config = useConfig();
  return useQuery({
    queryKey: gardenKeys.world,
    enabled: gardenAddress !== undefined,
    refetchInterval: 60_000,
    retry,
    queryFn: async (): Promise<World> => {
      const blockNumber = await readBlock(config, gardenKeys.world);
      const garden = { address: gardenAddress!, abi: gardenAbi, chainId: appChain.id } as const;
      const [live, forged] = await readContracts(config, {
        allowFailure: false,
        blockNumber,
        contracts: [
          { ...garden, functionName: "totalSupply" },
          { ...garden, functionName: "lastTokenId" },
        ],
      });
      return { live, forged };
    },
  });
}

/** A season's ranking (`rankingOf`, RULES.md §8). */
export interface SeasonRanking {
  season: bigint;
  /**
   * Its filled places, the first place first, each with the crystal's wins counted in the season: three at most.
   * Garden fills the places from the first, so none is empty before a filled one. A crystal shattered since keeps its
   * place.
   */
  top: readonly { crystal: bigint; wins: number }[];
  closed: boolean;
}

/**
 * The seasons known to be closed. A season is closed once and for all (`AlreadyClosed`), so whatever said it stands: a
 * read, a close's receipt, or Garden's refusal of a second close. A later read by a node behind the close would show
 * the season open again, and offer a close Garden refuses; it is not believed. Public, like every ranking.
 */
const closedSeasons = new Set<string>();
const seasonKey = (season: bigint) => `${scope.join("/")}/${season}`;

/**
 * The ranking of every season from the first to `current`, the one in progress by the chain's time, read again every
 * 20 seconds: anyone may publish a result or close a season meanwhile. Season 0 has no indexer (SEASON0.md §4), and
 * Garden keeps no list of the seasons still to close, so they are found by asking for each: one multicall where the
 * chain has Multicall3.
 *
 * It is one list under one key, whichever season is in progress, so that the rankings read so far stay on the page
 * when a season turns and when a read fails, and so that what a receipt writes into it is what the page shows. When a
 * new season begins the list is read again at once; the new season is not in it until then.
 */
export function useSeasons(current: bigint | undefined) {
  const config = useConfig();
  const queryClient = useQueryClient();
  // The season in progress when the read is made, not when the page was drawn.
  const upTo = useRef(current);
  upTo.current = current;
  const rankings = useQuery({
    queryKey: gardenKeys.rankings,
    enabled: gardenAddress !== undefined && current !== undefined,
    refetchInterval: 20_000,
    retry,
    queryFn: async (): Promise<SeasonRanking[]> => {
      const last = upTo.current;
      if (last === undefined) throw new Error("la stagione in corso non è ancora nota");
      const blockNumber = await readBlock(config, gardenKeys.seasons);
      const garden = { address: gardenAddress!, abi: gardenAbi, chainId: appChain.id } as const;
      const seasons = Array.from({ length: Number(last) }, (_, index) => BigInt(index + 1));
      const read = await readContracts(config, {
        allowFailure: false,
        blockNumber,
        contracts: seasons.map((season) => ({ ...garden, functionName: "rankingOf", args: [season] }) as const),
      });
      return seasons.map((season, index) => {
        const [crystals, wins, closed] = read[index]!;
        if (closed) closedSeasons.add(seasonKey(season));
        return {
          season,
          top: crystals.flatMap((crystal, place) => (crystal === 0n ? [] : [{ crystal, wins: wins[place] ?? 0 }])),
          closed: closedSeasons.has(seasonKey(season)),
        };
      });
    },
  });
  const listed = rankings.data ? BigInt(rankings.data.length) : undefined;
  useEffect(() => {
    if (current !== undefined && listed !== undefined && listed < current) {
      void queryClient.invalidateQueries({ queryKey: gardenKeys.rankings, exact: true });
    }
  }, [current, listed, queryClient]);
  return rankings;
}

/**
 * Whether a season reads closed at `block`: asked when a close was mined there and refused, to tell a season that
 * someone else closed first from any other refusal. False when the read fails: the page then says only what it knows.
 */
export async function readSeasonClosed(config: Config, season: bigint, block: bigint): Promise<boolean> {
  try {
    const [, , closed] = await readContract(config, {
      address: gardenAddress!,
      abi: gardenAbi,
      chainId: appChain.id,
      functionName: "rankingOf",
      args: [season],
      blockNumber: block,
    });
    return closed;
  } catch {
    return false;
  }
}

/** A crystal's wins and losses counted in a season (`scoreOf`): public, like its record. */
export interface SeasonScore {
  tokenId: bigint;
  wins: number;
  losses: number;
}

/**
 * The scores of some crystals in one season, read again every 20 seconds, in the order of `tokenIds`. A duel counts in
 * them once its result is published in time (RULES.md §8), so a duel just fought is not there yet.
 */
export function useSeasonScores(season: bigint | undefined, tokenIds: readonly bigint[] | undefined) {
  const config = useConfig();
  return useQuery({
    queryKey: gardenKeys.scores(season ?? 0n, tokenIds ?? []),
    enabled: gardenAddress !== undefined && season !== undefined && tokenIds !== undefined && tokenIds.length > 0,
    refetchInterval: 20_000,
    retry,
    queryFn: async (): Promise<SeasonScore[]> => {
      const blockNumber = await readBlock(config, gardenKeys.seasons);
      const garden = { address: gardenAddress!, abi: gardenAbi, chainId: appChain.id } as const;
      const scores = await readContracts(config, {
        allowFailure: false,
        blockNumber,
        contracts: tokenIds!.map(
          (tokenId) => ({ ...garden, functionName: "scoreOf", args: [season!, tokenId] }) as const,
        ),
      });
      return tokenIds!.map((tokenId, index) => ({
        tokenId,
        wins: scores[index]!.wins,
        losses: scores[index]!.losses,
      }));
    },
  });
}

/**
 * Writes into the page at once that a season is closed, as `useArenaUpdates` does for the Arena: it is closed for good,
 * whatever the endpoint answers next. Then the seasons are read again.
 */
export function useSeasonUpdates() {
  const queryClient = useQueryClient();
  const settle = async (season: bigint): Promise<void> => {
    closedSeasons.add(seasonKey(season));
    // A read under way would land after the change below, with the season still open.
    await queryClient.cancelQueries({ queryKey: gardenKeys.rankings, exact: true });
    queryClient.setQueryData<SeasonRanking[]>(
      gardenKeys.rankings,
      (rankings) =>
        rankings && rankings.map((ranking) => (ranking.season === season ? { ...ranking, closed: true } : ranking)),
    );
    void queryClient.invalidateQueries({ queryKey: gardenKeys.seasons });
  };
  return {
    /**
     * A close's receipt: the seasons are read from its block on, and so is each crystal of the season's top three
     * (`paid`), whose MANA has a new handle if the crystal still exists (SEASON0.md §2.2, Close a season).
     */
    closed: async (block: bigint, season: bigint, paid: readonly bigint[]): Promise<void> => {
      readFromBlock(gardenKeys.seasons, block);
      for (const tokenId of paid) readFromBlock(gardenKeys.crystal(tokenId), block);
      await settle(season);
      for (const tokenId of paid) {
        void queryClient.invalidateQueries({ queryKey: gardenKeys.crystal(tokenId), exact: true });
      }
    },
    /**
     * Garden refused a close because someone else had closed the season. Its refusal is as good as a receipt, though it
     * names no block to read from: the season is remembered as closed, so a node behind that close is not believed.
     */
    closedElsewhere: (season: bigint): Promise<void> => settle(season),
  };
}
