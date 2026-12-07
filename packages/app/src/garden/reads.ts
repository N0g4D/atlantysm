import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Address, Hex } from "viem";
import { useConfig, type Config } from "wagmi";
import { getBlockNumber, readContract, readContracts } from "wagmi/actions";
import { appChain } from "../chain";
import { gardenAddress } from "../env";
import { revertName } from "../format";
import { gardenAbi } from "./abi";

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
};

/**
 * The parameters a page states, read from Garden rather than written in the copy (DESIGN.md §8): another deployment
 * may change them. They are immutable, so they are read once.
 */
export interface GardenParams {
  charge: bigint;
  manaPerDay: bigint;
  levelCost: bigint;
  maxLevel: number;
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
      const [charge, manaPerDay, levelCost, maxLevel] = await readContracts(config, {
        allowFailure: false,
        contracts: [
          { ...garden, functionName: "CHARGE" },
          { ...garden, functionName: "MANA_PER_DAY" },
          { ...garden, functionName: "LEVEL_COST" },
          { ...garden, functionName: "MAX_LEVEL" },
        ],
      });
      return { charge, manaPerDay, levelCost, maxLevel };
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
 * leaves it. Every later read of the list, and of a forged crystal, comes from the receipt's block or after it.
 */
export function useListUpdates() {
  const queryClient = useQueryClient();
  const set = async (owner: Address, change: (ids: bigint[]) => bigint[]) => {
    const queryKey = gardenKeys.crystals(owner);
    // A read of the list already under way would land after this write, with the list as it was before the receipt.
    await queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData<bigint[]>(queryKey, (ids) => (ids ? change(ids) : ids));
    // Then read it again, now from the receipt's block on: the cancelled read is not resumed by itself, and a list not
    // read yet has nothing to write into.
    void queryClient.invalidateQueries({ queryKey, exact: true });
  };
  return {
    forged: (owner: Address, tokenId: bigint, block: bigint) => {
      readFromBlock(gardenKeys.crystals(owner), block);
      readFromBlock(gardenKeys.crystal(tokenId), block);
      return set(owner, (ids) =>
        ids.includes(tokenId) ? ids : [...ids, tokenId].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      );
    },
    shattered: (owner: Address, tokenId: bigint, block: bigint) => {
      readFromBlock(gardenKeys.crystals(owner), block);
      queryClient.removeQueries({ queryKey: gardenKeys.crystal(tokenId), exact: true });
      return set(owner, (ids) => ids.filter((id) => id !== tokenId));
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
