import { cleartext, MemoryStorage, ZamaSDK } from "@zama-fhe/sdk";
import { node } from "@zama-fhe/sdk/node";
import { createConfig } from "@zama-fhe/sdk/viem";
import type { Address, Hex, WalletClient } from "viem";
import { sleep, type Connection } from "./chain.ts";

/** How long one request to the relayer may take, its own retries included. */
const RELAYER_TIMEOUT = 10 * 60_000;
/** How often a decryption is tried again on Sepolia, where a mined receipt does not mean a result is ready. */
const ATTEMPTS = 4;

/**
 * Zama's SDK for one account: it encrypts inputs for Garden and that account, and decrypts what the account may read.
 * On Sepolia it talks to Zama's relayer, which needs no key there. On a local node the stack keeps every value in
 * the clear and the SDK reads it from the stack, with the same calls.
 */
export function createSdk(connection: Connection, walletClient: WalletClient): ZamaSDK {
  return new ZamaSDK(
    createConfig({
      chains: [connection.fheChain],
      publicClient: connection.publicClient,
      walletClient,
      // Permits and transport keys live for this run only.
      storage: new MemoryStorage(),
      relayers: { [connection.fheChain.id]: connection.network === "sepolia" ? node() : cleartext() },
    }),
  );
}

/** A choice for `attune`, encrypted for Garden and for the owner who will send it (SEASON0.md §4, Inputs). */
export async function encryptChoice(
  sdk: ZamaSDK,
  garden: Address,
  owner: Address,
  rise: boolean,
): Promise<{ choice: Hex; proof: Hex }> {
  const { encryptedValues, inputProof } = await sdk.encrypt(
    { values: [{ value: rise, type: "ebool" }], contractAddress: garden, userAddress: owner },
    { timeout: RELAYER_TIMEOUT },
  );
  const choice = encryptedValues[0];
  if (!choice) throw new Error("The SDK returned no encrypted value.");
  return { choice, proof: inputProof };
}

/**
 * What the SDK's account reads behind each handle, in order. Garden's values are all small unsigned integers, so
 * they come back as bigints whatever their encrypted type.
 */
export async function decrypt(
  connection: Connection,
  sdk: ZamaSDK,
  garden: Address,
  handles: readonly Hex[],
): Promise<bigint[]> {
  const inputs = handles.map((encryptedValue) => ({ encryptedValue, contractAddress: garden }));
  const values = await retried(connection, "decryption", () =>
    sdk.decryption.decryptValues(inputs, { timeout: RELAYER_TIMEOUT }),
  );
  return handles.map((handle) => {
    const value = values[handle];
    if (typeof value !== "bigint" && typeof value !== "number") {
      throw new Error(`Handle ${handle} decrypted to ${String(value)}, not to a number.`);
    }
    return BigInt(value);
  });
}

/** A duel's outcome, which anyone may decrypt, with the KMS proof that `publish` checks (SEASON0.md §2.2). */
export async function decryptOutcome(
  connection: Connection,
  sdk: ZamaSDK,
  creatorWins: Hex,
): Promise<{ creatorWon: boolean; proof: Hex }> {
  const result = await retried(connection, "public decryption", () =>
    sdk.decryption.decryptPublicValues([creatorWins], { timeout: RELAYER_TIMEOUT }),
  );
  const value = result.clearValues[creatorWins];
  if (typeof value !== "boolean") throw new Error(`The outcome decrypted to ${String(value)}, not to a boolean.`);
  return { creatorWon: value, proof: result.decryptionProof };
}

/**
 * Whether the SDK's account is refused `handles`, and how. It must be: a refusal is the expected answer, and a value
 * coming back would break RULES.md §3, invariant 3. One attempt, since a refusal is not something to try again.
 */
export async function refusal(sdk: ZamaSDK, garden: Address, handles: readonly Hex[]): Promise<string> {
  const inputs = handles.map((encryptedValue) => ({ encryptedValue, contractAddress: garden }));
  let values: Record<Hex, unknown>;
  try {
    values = await sdk.decryption.decryptValues(inputs, { timeout: 2 * 60_000 });
  } catch (error) {
    // The SDK's own errors are named for what happened. Any other is told by its first line.
    return error instanceof Error && error.name !== "Error" ? error.name : describe(error);
  }
  throw new Error(`An account that must not read these handles decrypted them: ${JSON.stringify(values, stringify)}`);
}

async function retried<T>(connection: Connection, what: string, request: () => Promise<T>): Promise<T> {
  // On a local node the value is there as soon as the transaction is mined, so a failure is a failure.
  const attempts = connection.network === "sepolia" ? ATTEMPTS : 1;
  for (let attempt = 1; ; attempt++) {
    try {
      return await request();
    } catch (error) {
      if (attempt >= attempts) throw error;
      console.log(`  ${what} failed (${describe(error)}), trying again in ${attempt * 20} s`);
      await sleep(attempt * 20_000);
    }
  }
}

/** An error's name and message, with the cause that the SDK wraps. */
export function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause instanceof Error ? `: ${firstLine(error.cause.message)}` : "";
  return `${error.name}: ${firstLine(error.message)}${cause}`;
}

function firstLine(text: string): string {
  return text.split("\n")[0] ?? text;
}

function stringify(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}
