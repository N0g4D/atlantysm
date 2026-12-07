import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Address, Hex } from "viem";
import { useConfig } from "wagmi";
import { readContract, readContracts } from "wagmi/actions";
import { appChain } from "../chain";
import { gardenAddress } from "../env";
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

/** The ids of the crystals `owner` holds, lowest first. */
export function useMyCrystals(owner: Address | undefined) {
  const config = useConfig();
  return useQuery({
    queryKey: gardenKeys.crystals(owner),
    enabled: gardenAddress !== undefined && owner !== undefined,
    queryFn: async (): Promise<bigint[]> => {
      const garden = { address: gardenAddress!, abi: gardenAbi, chainId: appChain.id } as const;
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

/**
 * One crystal, read again every minute: its MANA grows by the hour, and an action elsewhere (a duel, a season's close)
 * gives it new handles. A crystal shattered meanwhile fails with `ERC721NonexistentToken`.
 */
export function useCrystal(tokenId: bigint) {
  const config = useConfig();
  return useQuery({
    queryKey: gardenKeys.crystal(tokenId),
    enabled: gardenAddress !== undefined,
    refetchInterval: 60_000,
    queryFn: async (): Promise<CrystalState> => {
      const view = await readContract(config, {
        address: gardenAddress!,
        abi: gardenAbi,
        chainId: appChain.id,
        functionName: "crystalOf",
        args: [tokenId],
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
  });
}

/**
 * Writes what a receipt says into the list of the player's crystals: a crystal forged joins it, a crystal shattered
 * leaves it. Reading the list again would ask the app's endpoint, which may answer from a node a block behind the
 * receipt, and show the list as it was. A list not read yet is read when it is needed.
 */
export function useListUpdates() {
  const queryClient = useQueryClient();
  const set = (owner: Address, change: (ids: bigint[]) => bigint[]) =>
    queryClient.setQueryData<bigint[]>(gardenKeys.crystals(owner), (ids) => (ids ? change(ids) : ids));
  return {
    forged: (owner: Address, tokenId: bigint) =>
      set(owner, (ids) =>
        ids.includes(tokenId) ? ids : [...ids, tokenId].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      ),
    shattered: (owner: Address, tokenId: bigint) => {
      queryClient.removeQueries({ queryKey: gardenKeys.crystal(tokenId), exact: true });
      set(owner, (ids) => ids.filter((id) => id !== tokenId));
    },
  };
}

/** Reads a crystal again now, bypassing the cache, and returns what it holds. */
export function useRefreshCrystal() {
  const queryClient = useQueryClient();
  return async (tokenId: bigint): Promise<CrystalState | undefined> => {
    await queryClient.refetchQueries({ queryKey: gardenKeys.crystal(tokenId), exact: true });
    return queryClient.getQueryData<CrystalState>(gardenKeys.crystal(tokenId));
  };
}
