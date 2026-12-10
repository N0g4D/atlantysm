import { anvil as fheAnvil, sepolia as fheSepolia, type FheChain } from "@zama-fhe/sdk/chains";
import { defineChain, getAddress, isAddress, type Address, type Chain } from "viem";
import { anvil as viemAnvil, sepolia as viemSepolia } from "viem/chains";
import { sepoliaRpcUrl } from "./env";

/**
 * The chain the app plays on. Season 0 runs on Sepolia only (RULES.md §11), and so does every build of the app.
 *
 * In development, `vite --mode anvil` points it at a local anvil that holds Zama's cleartext FHEVM stack and a Garden
 * of its own, which `pnpm --filter garden anvil` serves (SEASON0.md §4). Its settings come from the file that command
 * writes, `.env.anvil.local`. The mode is fixed at build time, so a production build holds only Sepolia.
 */
export const local: LocalChain | undefined = import.meta.env.MODE === "anvil" ? localSettings() : undefined;

export interface LocalChain {
  rpcUrl: string;
  /** What the cleartext stack of this protocol generation signs for, instead of the SDK preset's older values. */
  gatewayChainId: number;
  decryptionAddress: Address;
  inputVerificationAddress: Address;
}

function localSettings(): LocalChain {
  const env = import.meta.env;
  const rpcUrl = env.VITE_LOCAL_RPC_URL?.trim();
  const gatewayChainId = Number(env.VITE_LOCAL_GATEWAY_CHAIN_ID);
  const decryption = env.VITE_LOCAL_DECRYPTION_ADDRESS?.trim() ?? "";
  const inputVerification = env.VITE_LOCAL_INPUT_VERIFICATION_ADDRESS?.trim() ?? "";
  if (!rpcUrl || !Number.isSafeInteger(gatewayChainId) || !isAddress(decryption) || !isAddress(inputVerification)) {
    throw new Error("The anvil mode needs the settings that `pnpm --filter garden anvil` writes to .env.anvil.local.");
  }
  return {
    rpcUrl,
    gatewayChainId,
    decryptionAddress: getAddress(decryption),
    inputVerificationAddress: getAddress(inputVerification),
  };
}

const rpcUrl = local?.rpcUrl ?? sepoliaRpcUrl ?? fheSepolia.network;

/**
 * The chain for wagmi, with the endpoint the app reads from. A wallet that does not know the chain is offered the same
 * endpoint when wagmi asks it to add the chain.
 */
export const appChain: Chain =
  // The mode written out, not `local`: a build folds this test away, and the anvil branch with it.
  import.meta.env.MODE === "anvil"
    ? defineChain({ ...viemAnvil, rpcUrls: { default: { http: [rpcUrl] } } })
    : defineChain({ ...viemSepolia, rpcUrls: { default: { http: [rpcUrl] } } });

/**
 * The chain for Zama's SDK. Sepolia's protocol addresses and its relayer come from the SDK's preset, never from here
 * (SEASON0.md §2), and its reads go to the same endpoint as wagmi's. A local node's come from its stack, through the
 * settings above.
 */
export const fheChain: FheChain =
  import.meta.env.MODE === "anvil" && local
    ? {
        ...fheAnvil,
        network: rpcUrl,
        gatewayChainId: local.gatewayChainId,
        verifyingContractAddressDecryption: local.decryptionAddress,
        verifyingContractAddressInputVerification: local.inputVerificationAddress,
      }
    : { ...fheSepolia, network: rpcUrl };
