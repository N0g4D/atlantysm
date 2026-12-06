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
  return error.name === "UserRejectedRequestError" || ("code" in error && error.code === 4001);
}
