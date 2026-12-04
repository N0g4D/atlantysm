import { parseAbi, type Address, type Hex } from "viem";
import type { Connection } from "./chain.ts";

/** What the round asks of Zama's host contracts. Each answers only some of these. */
const hostAbi = parseAbi([
  "function getVersion() view returns (string)",
  "function getFHEVMExecutorAddress() view returns (address)",
  "function getHCULimitAddress() view returns (address)",
  "function getInputVerifierAddress() view returns (address)",
  "function getGlobalHCUCapPerBlock() view returns (uint48)",
  "function getMaxHCUPerTx() view returns (uint48)",
  "function getMaxHCUDepthPerTx() view returns (uint48)",
  "function isBlockHCUWhitelisted(address account) view returns (bool)",
  "function paused() view returns (bool)",
  "function persistAllowed(bytes32 handle, address account) view returns (bool)",
  "function isAllowedForDecryption(bytes32 handle) view returns (bool)",
]);

/**
 * The versions of the host contracts that SEASON0.md §2.6 was measured on: the test stack of `@fhevm/forge` 0.13.1
 * (its `LocalHostVersions.sol`). The cleartext stack a local round runs on is the same generation and must report
 * exactly these. Sepolia may be ahead, and the record says by how much.
 */
export const TEST_STACK_VERSIONS: Readonly<Record<HostName, string>> = {
  ACL: "ACL v0.4.0",
  FHEVMExecutor: "FHEVMExecutor v0.5.0",
  KMSVerifier: "KMSVerifier v0.3.0",
  InputVerifier: "InputVerifier v0.2.0",
  HCULimit: "HCULimit v0.3.0",
};

/** The caps SEASON0.md §2.3, rule 7, counts on. */
export const HCU_PER_TX_CAP = 20_000_000n;
export const HCU_DEPTH_CAP = 5_000_000n;
/** The ceiling of the cap per block: at it, the cap refuses nothing. */
export const HCU_PER_BLOCK_CEILING = 2n ** 48n - 1n;

export type HostName = "ACL" | "FHEVMExecutor" | "KMSVerifier" | "InputVerifier" | "HCULimit";

export interface Hosts {
  /** The chain's latest block when the readings were taken. */
  block: bigint;
  contracts: Record<HostName, { address: Address; version: string }>;
  aclPaused: boolean;
  hcuPerTxCap: bigint;
  hcuDepthCap: bigint;
  hcuPerBlockCap: bigint;
  /** Whether Garden is exempt from the cap per block. */
  gardenWhitelisted: boolean;
}

/**
 * SEASON0.md §6: the versions the host contracts report, the HCU caps, and whether Garden shares the cap per block.
 * The ACL and the KMS verifier are the ones the SDK names for the chain, which are the ones `ZamaEthereumConfig`
 * compiles into Garden. The others are read from the contracts themselves, which is where Garden's calls go.
 */
export async function readHosts(connection: Connection, garden: Address): Promise<Hosts> {
  const client = connection.publicClient;
  const block = await client.getBlockNumber();
  // At the node's latest block, not pinned to `block`: a public endpoint may answer from a node that has not seen it
  // yet, and these contracts change only when Zama upgrades them.
  const read = <T>(address: Address, functionName: string, args: readonly unknown[] = []) =>
    client.readContract({ address, abi: hostAbi, functionName, args } as never) as Promise<T>;

  const acl = connection.fheChain.aclContractAddress;
  const kmsVerifier = connection.fheChain.kmsContractAddress;
  const executor = await read<Address>(acl, "getFHEVMExecutorAddress");
  const inputVerifier = await read<Address>(executor, "getInputVerifierAddress");
  const hcuLimit = await read<Address>(executor, "getHCULimitAddress");
  if (inputVerifier.toLowerCase() !== connection.fheChain.inputVerifierContractAddress.toLowerCase()) {
    throw new Error(`The executor verifies inputs at ${inputVerifier}, and the SDK expects another verifier.`);
  }

  const addresses: Record<HostName, Address> = {
    ACL: acl,
    FHEVMExecutor: executor,
    KMSVerifier: kmsVerifier,
    InputVerifier: inputVerifier,
    HCULimit: hcuLimit,
  };
  const contracts = {} as Hosts["contracts"];
  for (const name of Object.keys(addresses) as HostName[]) {
    contracts[name] = { address: addresses[name], version: await read<string>(addresses[name], "getVersion") };
  }

  return {
    block,
    contracts,
    aclPaused: await read<boolean>(acl, "paused"),
    hcuPerTxCap: BigInt(await read<number | bigint>(hcuLimit, "getMaxHCUPerTx")),
    hcuDepthCap: BigInt(await read<number | bigint>(hcuLimit, "getMaxHCUDepthPerTx")),
    hcuPerBlockCap: BigInt(await read<number | bigint>(hcuLimit, "getGlobalHCUCapPerBlock")),
    gardenWhitelisted: await read<boolean>(hcuLimit, "isBlockHCUWhitelisted", [garden]),
  };
}

/** The host contracts whose version differs from the test stack's, as "name: reported (test stack: expected)". */
export function versionDifferences(hosts: Hosts): string[] {
  return (Object.keys(hosts.contracts) as HostName[])
    .filter((name) => hosts.contracts[name].version !== TEST_STACK_VERSIONS[name])
    .map((name) => `${hosts.contracts[name].version} (test stack: ${TEST_STACK_VERSIONS[name]})`);
}

/**
 * Refuses a chain the round cannot run on. A paused ACL makes every encrypted call revert (SEASON0.md §2), and caps
 * below the design's would refuse a close or a join. A cap per block below its ceiling refuses nothing by itself,
 * so it is only reported: a busy block could then make a call fail.
 */
export function assertHostsUsable(hosts: Hosts): string[] {
  if (hosts.aclPaused) throw new Error("Zama's ACL is paused: no crystal can act until it resumes (RULES.md §3).");
  if (hosts.hcuPerTxCap < HCU_PER_TX_CAP || hosts.hcuDepthCap < HCU_DEPTH_CAP) {
    throw new Error(
      `The HCU caps are ${hosts.hcuPerTxCap} per transaction and ${hosts.hcuDepthCap} deep, below the ` +
        `${HCU_PER_TX_CAP} and ${HCU_DEPTH_CAP} of SEASON0.md §2.3, rule 7. Check §2.6 against them before playing.`,
    );
  }
  const warnings: string[] = [];
  if (!hosts.gardenWhitelisted && hosts.hcuPerBlockCap < HCU_PER_BLOCK_CEILING) {
    warnings.push(
      `The HCU cap per block is ${hosts.hcuPerBlockCap}, below its ceiling, and Garden shares it with every other ` +
        "application: a join or a close can fail in a busy block.",
    );
  }
  return warnings;
}

/**
 * Whether `account` holds a lasting grant on `handle`: it may compute on it, and decrypt it if it is a user. Asked
 * at `blockNumber` when one is given, so that a node which has not caught up cannot answer for an older state.
 */
export function isAllowed(
  connection: Connection,
  handle: Hex,
  account: Address,
  blockNumber?: bigint,
): Promise<boolean> {
  return connection.publicClient.readContract({
    address: connection.fheChain.aclContractAddress,
    abi: hostAbi,
    functionName: "persistAllowed",
    args: [handle, account],
    blockNumber,
  });
}

/** Whether anyone may decrypt `handle`. Only a duel's outcome ever is (SEASON0.md §2.3, rule 4). */
export function isPubliclyDecryptable(connection: Connection, handle: Hex, blockNumber?: bigint): Promise<boolean> {
  return connection.publicClient.readContract({
    address: connection.fheChain.aclContractAddress,
    abi: hostAbi,
    functionName: "isAllowedForDecryption",
    args: [handle],
    blockNumber,
  });
}
