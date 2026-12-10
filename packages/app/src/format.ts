import { BaseError, ContractFunctionRevertedError, formatEther } from "viem";

/** `0x1234…abcd`, as wallets show an address. */
export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * What went wrong, in a line. viem and wagmi errors carry a short message without the request's details; anything
 * else gives its own. Errors are shown, never swallowed (SEASON0.md §4).
 */
export function describeError(error: Error): string {
  const short = "shortMessage" in error && typeof error.shortMessage === "string" ? error.shortMessage : "";
  return short || error.message;
}

/** Whether the wallet's user turned the request down (EIP-1193 error 4001). */
export function isRejection(error: Error): boolean {
  if (error.name === "UserRejectedRequestError" || error.name === "SigningRejectedError") return true;
  if ("code" in error && error.code === 4001) return true;
  // viem wraps the wallet's answer in the error of the action that asked for it.
  return error instanceof BaseError && error.walk((cause) => isRejectionCause(cause)) !== null;
}

function isRejectionCause(cause: unknown): boolean {
  return (
    cause instanceof Error &&
    (cause.name === "UserRejectedRequestError" || ("code" in cause && (cause as { code: unknown }).code === 4001))
  );
}

/**
 * A message shown after a prefix and a colon, as in "Decifratura non riuscita: …". Italian takes a small letter there,
 * and the sentence ends after it, so the message loses its capital (unless it starts with an acronym, as "SDK") and its
 * full stop.
 */
export function fragment(message: string): string {
  const text = message.trim().replace(/[.\s]+$/, "");
  return /^[A-ZÀ-Ý][a-zà-ÿ]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

/** Integers in Italian: thousands grouped with a dot, as in "1.250". */
const integers = new Intl.NumberFormat("it-IT", { useGrouping: true, maximumFractionDigits: 0 });

/** A whole number, as Italian writes it. Garden counts MANA, levels and ids in whole units. */
export function formatCount(value: bigint | number): string {
  return integers.format(value);
}

/** An amount of wei in ETH, as Italian writes it: "0,01 ETH". Every digit Garden holds is kept. */
export function formatEth(wei: bigint): string {
  const [whole = "0", fraction] = formatEther(wei).split(".");
  return `${integers.format(BigInt(whole))}${fraction ? `,${fraction}` : ""} ETH`;
}

/** "1 vittoria", "2 vittorie": a count with the noun that agrees with it. */
export function counted(value: bigint | number, one: string, many: string): string {
  return `${formatCount(value)} ${BigInt(value) === 1n ? one : many}`;
}

/**
 * The name of the custom error a contract reverted with, when viem could decode it from Garden's ABI: "CrystalWaiting",
 * "NotOwner". Undefined for any other failure.
 */
export function revertName(error: Error): string | undefined {
  if (!(error instanceof BaseError)) return undefined;
  const reverted = error.walk((cause) => cause instanceof ContractFunctionRevertedError);
  return reverted instanceof ContractFunctionRevertedError ? reverted.data?.errorName : undefined;
}
