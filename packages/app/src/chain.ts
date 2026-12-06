import { sepolia as fheSepolia } from "@zama-fhe/sdk/chains";
import { defineChain } from "viem";
import { sepolia as viemSepolia } from "viem/chains";
import { sepoliaRpcUrl } from "./env";

// Season 0 runs on Sepolia only (RULES.md §11), so the app knows no other chain.

const rpcUrl = sepoliaRpcUrl ?? fheSepolia.network;

/**
 * Sepolia for wagmi, with the endpoint the app reads from. A wallet that does not know the chain is offered the same
 * endpoint when wagmi asks it to add Sepolia.
 */
export const sepolia = defineChain({ ...viemSepolia, rpcUrls: { default: { http: [rpcUrl] } } });

/**
 * Sepolia for Zama's SDK. The protocol's addresses and its relayer come from the SDK's preset, never from here
 * (SEASON0.md §2), and its reads go to the same endpoint as wagmi's.
 */
export const fheChain = { ...fheSepolia, network: rpcUrl };
