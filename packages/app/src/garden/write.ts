import type { Address, Hex, ReplacementReason, TransactionReceipt } from "viem";
import { waitForTransactionReceipt } from "viem/actions";
import type { Config } from "wagmi";
import { simulateContract, writeContract } from "wagmi/actions";
import { appChain } from "../chain";
import { gardenAbi } from "./abi";

/** The calls of SEASON0.md §2.4 that these pages send, with their arguments. */
export type GardenCall =
  | { functionName: "forge"; args?: undefined; value: bigint }
  | { functionName: "shatter"; args: readonly [bigint]; value?: undefined }
  | { functionName: "attune"; args: readonly [bigint, Hex, Hex]; value?: undefined }
  | { functionName: "openLobby"; args: readonly [bigint, bigint]; value?: undefined }
  | { functionName: "cancelLobby"; args: readonly [bigint]; value?: undefined }
  | { functionName: "joinLobby"; args: readonly [bigint, bigint]; value?: undefined }
  | { functionName: "publish"; args: readonly [bigint, boolean, Hex]; value?: undefined }
  | { functionName: "closeSeason"; args: readonly [bigint]; value?: undefined };

/**
 * Where a write stands, for the words of its pending state (SEASON0.md §4: waiting is a state): Garden checking the
 * call, the wallet asking the player, the chain mining it.
 */
export type WriteStep = "checking" | "confirming" | "mining";

/**
 * A transaction that was mined and reverted: Garden accepted the simulation and refused the call itself, so something
 * changed in between. The receipt carries no reason, but it says at which block, and a page can read there what
 * changed: a season that someone else closed first, for one.
 */
export class RevertedOnChainError extends Error {
  override name = "RevertedOnChainError";
  constructor(readonly receipt: TransactionReceipt) {
    super(`la transazione ${receipt.transactionHash} è fallita sulla catena`);
  }
}

/**
 * Sends one call to Garden, and resolves with its receipt once it is mined and succeeded.
 *
 * - `checking` is reported before anything is awaited, so that the button that started the call is disabled before a
 *   second click can send it twice.
 * - The call is simulated through the app's endpoint, as the account that will send it. A call Garden refuses (a
 *   crystal waiting in a lobby, another owner's crystal) fails here with Garden's own error, before the wallet asks
 *   anything.
 * - The transaction carries no gas limit (SEASON0.md §4): viem sends `eth_sendTransaction` without one, and the wallet
 *   asks its node, which prices gas by the rules Sepolia runs (Glamsterdam since October 2026). The simulation's
 *   request carries none either.
 * - The receipt is awaited with viem's own action, which returns a reverted receipt, where wagmi's throws an error
 *   without Garden's reason. A reverted call is an error: a mined transaction is not a done one.
 * - A wallet's "speed up" sends the same call again at a higher price, and its receipt stands for it. A "cancel", or
 *   any other transaction at the same nonce, means the call was never made, even if what replaced it succeeded.
 */
export async function sendToGarden(
  config: Config,
  garden: Address,
  account: Address,
  call: GardenCall,
  onStep: (step: WriteStep, hash?: Hex) => void,
): Promise<TransactionReceipt> {
  onStep("checking");
  const hash = await simulateAndSend(
    config,
    { address: garden, abi: gardenAbi, chainId: appChain.id, account },
    call,
    () => onStep("confirming"),
  );
  onStep("mining", hash);
  let replaced: ReplacementReason | undefined;
  const receipt = await waitForTransactionReceipt(config.getClient({ chainId: appChain.id }), {
    hash,
    onReplaced: (replacement) => {
      replaced = replacement.reason;
    },
    // No deadline: a Sepolia transaction may wait in the pool longer than viem's default three minutes, and the page
    // keeps saying that it waits.
    timeout: 0,
  });
  if (replaced !== undefined && replaced !== "repriced") {
    throw new Error("la transazione è stata annullata o sostituita nel wallet");
  }
  if (receipt.status !== "success") throw new RevertedOnChainError(receipt);
  return receipt;
}

/** One branch per call, so that wagmi checks each one's arguments against Garden's ABI. */
async function simulateAndSend(
  config: Config,
  target: { address: Address; abi: typeof gardenAbi; chainId: number; account: Address },
  call: GardenCall,
  confirming: () => void,
): Promise<Hex> {
  switch (call.functionName) {
    case "forge": {
      const { request } = await simulateContract(config, { ...target, functionName: "forge", value: call.value });
      confirming();
      return writeContract(config, request);
    }
    case "shatter": {
      const { request } = await simulateContract(config, { ...target, functionName: "shatter", args: call.args });
      confirming();
      return writeContract(config, request);
    }
    case "attune": {
      const { request } = await simulateContract(config, { ...target, functionName: "attune", args: call.args });
      confirming();
      return writeContract(config, request);
    }
    case "openLobby": {
      const { request } = await simulateContract(config, { ...target, functionName: "openLobby", args: call.args });
      confirming();
      return writeContract(config, request);
    }
    case "cancelLobby": {
      const { request } = await simulateContract(config, { ...target, functionName: "cancelLobby", args: call.args });
      confirming();
      return writeContract(config, request);
    }
    case "joinLobby": {
      const { request } = await simulateContract(config, { ...target, functionName: "joinLobby", args: call.args });
      confirming();
      return writeContract(config, request);
    }
    case "publish": {
      const { request } = await simulateContract(config, { ...target, functionName: "publish", args: call.args });
      confirming();
      return writeContract(config, request);
    }
    case "closeSeason": {
      const { request } = await simulateContract(config, { ...target, functionName: "closeSeason", args: call.args });
      confirming();
      return writeContract(config, request);
    }
  }
}
