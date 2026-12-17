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

/** The parts of a moment, in the player's own time zone. */
const momentParts = new Intl.DateTimeFormat("it-IT", {
  weekday: "long",
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
});

/**
 * A moment of the chain, in seconds since 1970, as a sentence says it after "prima delle" or "dalle": "12:34 di
 * domenica 13 dicembre (CET)", in the player's time zone. "di" and the weekday spare the article, which Italian elides
 * before some days ("dell'11"). Garden counts seconds, the page minutes: a deadline is rounded down, so that "prima
 * delle 12:34" is never too late, and the start of something up, so that "dalle 12:35" is never too early.
 */
export function formatMoment(seconds: bigint, round: "down" | "up"): string {
  const minutes = round === "down" ? seconds / 60n : (seconds + 59n) / 60n;
  const parts = momentParts.formatToParts(new Date(Number(minutes * 60_000n)));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((each) => each.type === type)?.value ?? "";
  return `${part("hour")}:${part("minute")} di ${part("weekday")} ${part("day")} ${part("month")} (${part("timeZoneName")})`;
}

/** A moment of the chain as an ISO date, for `<time dateTime>`: the exact second, where the words round it. */
export function isoOf(seconds: bigint): string {
  return new Date(Number(seconds) * 1000).toISOString();
}

/**
 * A span of time Garden counts in seconds, in the largest unit that says it exactly: "24 ore", "1 ora", "3 giorni",
 * "10 minuti". Days only from two, since RULES.md speaks of a lobby's 24 hours.
 */
export function formatDuration(seconds: bigint): string {
  if (seconds >= 2n * 86_400n && seconds % 86_400n === 0n) return counted(seconds / 86_400n, "giorno", "giorni");
  if (seconds >= 3_600n && seconds % 3_600n === 0n) return counted(seconds / 3_600n, "ora", "ore");
  if (seconds >= 60n && seconds % 60n === 0n) return counted(seconds / 60n, "minuto", "minuti");
  return counted(seconds, "secondo", "secondi");
}

/**
 * How long is left until a moment of the chain, for a countdown: in words, as a sentence says it after "tra" ("2
 * giorni, 4 ore e 13 minuti"), and as a figure with its two largest units ("2 g 4 h"). The seconds are dropped, never
 * rounded up, and under a minute it says so: the chain's time is its latest block's as the page last read it, some
 * seconds old, so no page knows the second, and the rounding must not add to what the page is behind by.
 */
export function formatRemaining(seconds: bigint): { words: string; figure: string } {
  const minutes = seconds / 60n;
  if (minutes <= 0n) return { words: "meno di un minuto", figure: "< 1 min" };
  const days = minutes / 1_440n;
  const hours = (minutes % 1_440n) / 60n;
  const rest = minutes % 60n;
  const parts = [
    days > 0n ? counted(days, "giorno", "giorni") : "",
    hours > 0n ? counted(hours, "ora", "ore") : "",
    rest > 0n ? counted(rest, "minuto", "minuti") : "",
  ].filter((part) => part !== "");
  const last = parts.pop() ?? "";
  return {
    words: parts.length > 0 ? `${parts.join(", ")} e ${last}` : last,
    figure: days > 0n ? `${days} g ${hours} h` : hours > 0n ? `${hours} h ${rest} min` : `${rest} min`,
  };
}
