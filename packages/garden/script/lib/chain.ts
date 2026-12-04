import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CLEARTEXT_DECRYPTION_ADDRESS,
  CLEARTEXT_GATEWAY_CHAIN_ID,
  CLEARTEXT_INPUT_VERIFICATION_ADDRESS,
} from "@fhevm/host-contracts-cleartext";
import { anvil as fheAnvil, sepolia as fheSepolia, type FheChain } from "@zama-fhe/sdk/chains";
import { createPublicClient, createTestClient, http, type Chain, type PublicClient, type Transport } from "viem";
import { anvil, sepolia } from "viem/chains";

/** `packages/garden`, wherever the script is run from. */
export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** Sepolia, where Season 0 runs, or an anvil that holds the cleartext FHEVM stack (`script/local.ts`). */
export type Network = "sepolia" | "local";

export interface Connection {
  network: Network;
  rpcUrl: string;
  chain: Chain;
  /** The chain as Zama's SDK describes it: the protocol's addresses and its relayer. */
  fheChain: FheChain;
  publicClient: PublicClient<Transport, Chain>;
  /** Where a transaction or an address can be looked up, on Sepolia. */
  explorer: string | undefined;
}

/**
 * Connects to the node and tells which of the two networks it is from its chain id. Any other chain is refused:
 * the round sends transactions, and Season 0 is a testnet season (RULES.md §11).
 */
export async function connect(rpcUrl: string): Promise<Connection> {
  const probe = createPublicClient({ transport: http(rpcUrl) });
  const chainId = await probe.getChainId();

  if (chainId === sepolia.id) {
    const chain: Chain = { ...sepolia, rpcUrls: { default: { http: [rpcUrl] } } };
    return {
      network: "sepolia",
      rpcUrl,
      chain,
      // The protocol's addresses come from the SDK's preset, never from here (SEASON0.md §2).
      fheChain: { ...fheSepolia, network: rpcUrl },
      publicClient: createPublicClient({ chain, transport: http(rpcUrl) }),
      explorer: sepolia.blockExplorers.default.url,
    };
  }
  if (chainId === anvil.id) {
    const chain: Chain = { ...anvil, rpcUrls: { default: { http: [rpcUrl] } } };
    return {
      network: "local",
      rpcUrl,
      chain,
      // The SDK's preset for a local node carries the gateway settings of an older stack. The cleartext stack of
      // this protocol generation signs for other ones, which its own package exports. With the preset's, the
      // stack's KMS verifier refuses every decryption permit (`CleartextErrorInvalidUserDecryptSignature`).
      fheChain: {
        ...fheAnvil,
        network: rpcUrl,
        gatewayChainId: Number(CLEARTEXT_GATEWAY_CHAIN_ID),
        verifyingContractAddressDecryption: CLEARTEXT_DECRYPTION_ADDRESS,
        verifyingContractAddressInputVerification: CLEARTEXT_INPUT_VERIFICATION_ADDRESS,
      },
      // A local node mines a transaction as it arrives: asking for its receipt every four seconds, as for Sepolia's
      // blocks, would be most of what a local round takes.
      publicClient: createPublicClient({ chain, transport: http(rpcUrl), pollingInterval: 100 }),
      explorer: undefined,
    };
  }
  throw new Error(`Chain ${chainId} is neither Sepolia nor a local anvil: the round does not run there.`);
}

/** The time of the chain's latest block, which is what Garden reads. */
export async function chainTime(connection: Connection): Promise<bigint> {
  return (await connection.publicClient.getBlock({ blockTag: "latest" })).timestamp;
}

/**
 * Returns once the chain has reached `timestamp`. Sepolia is waited for. A local node is moved there, so that a
 * round that takes the better part of an hour on Sepolia takes seconds in a test.
 */
export async function waitUntil(connection: Connection, timestamp: bigint, why: string): Promise<void> {
  let now = await chainTime(connection);
  if (now >= timestamp) return;

  if (connection.network === "local") {
    const node = createTestClient({ mode: "anvil", chain: connection.chain, transport: http(connection.rpcUrl) });
    await node.setNextBlockTimestamp({ timestamp });
    await node.mine({ blocks: 1 });
    return;
  }

  console.log(`  waiting ${formatDuration(timestamp - now)} ${why}`);
  let lastReport = now;
  while (now < timestamp) {
    const left = timestamp - now;
    // Sepolia makes a block every 12 seconds: asking more often learns nothing.
    await sleep(Number(left < 12n ? 12n : left > 60n ? 60n : left) * 1000);
    now = await chainTime(connection);
    if (now < timestamp && now - lastReport >= 300n) {
      console.log(`  ${formatDuration(timestamp - now)} left ${why}`);
      lastReport = now;
    }
  }
}

export function sleep(milliseconds: number): Promise<void> {
  return new Promise((done) => setTimeout(done, milliseconds));
}

/** A length of time in the largest units that say it exactly: "3 days", "14 min 24 s". */
export function formatDuration(seconds: bigint): string {
  const units: [bigint, string, string][] = [
    [86_400n, "day", "days"],
    [3_600n, "h", "h"],
    [60n, "min", "min"],
    [1n, "s", "s"],
  ];
  const parts: string[] = [];
  let left = seconds < 0n ? 0n : seconds;
  for (const [size, one, many] of units) {
    const count = left / size;
    left %= size;
    if (count > 0n) parts.push(`${count} ${count === 1n ? one : many}`);
  }
  return parts.length > 0 ? parts.join(" ") : "0 s";
}
