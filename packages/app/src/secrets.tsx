import { useZamaSDK } from "@zama-fhe/react-sdk";
import { isRetryable, NoCiphertextError, NotEntitledError, RelayerRequestFailedError } from "@zama-fhe/sdk";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Address, Hex } from "viem";
import { useAccount, useConfig } from "wagmi";
import { watchAccount } from "wagmi/actions";
import { appChain } from "./chain";
import { gardenAddress } from "./env";

/**
 * What the player has decrypted, and how it gets decrypted (SEASON0.md §4, "Secrets on request").
 *
 * - **On a click.** Nothing here runs by itself: a page calls `reveal` when the player asks. The first time, the wallet
 *   signs a permit for Garden (an EIP-712 signature, not a transaction); then Zama's relayer decrypts the handles for
 *   that account. A page may also read again, without asking, a crystal the player has already decrypted and whose
 *   handles changed, but only in the quiet mode, which never opens the wallet.
 * - **For one account on one chain.** Every value is kept under the account, the chain and Garden it was decrypted for,
 *   and the page reads only those of the current ones. When any of them changes, or the wallet disconnects, everything
 *   is dropped. A decryption belongs to the session it was asked in (`begin`): once the wallet has changed, even back to
 *   the same account, it stops before its next step, and what it decrypted is thrown away.
 *   One path is the SDK's own: if Zama's relayer answers that the KMS context of a permit was revoked, the SDK signs a
 *   new permit by itself (`recoverPermits`), even in the middle of a quiet read. The app cannot turn that off; it
 *   happens only when Zama rotates its keys.
 * - **In memory only.** A reload forgets every value: nothing decrypted is written to storage by the app, and the
 *   SDK's own cache of decrypted values is kept in memory too (providers.tsx).
 *
 * Values are kept by handle. Garden gives a crystal new handles whenever its level or MANA may have changed (an
 * attunement, a duel, a transfer), so a value read for an old handle is never shown as the current one.
 */
export interface Secrets {
  /** The clear value behind `handle`, if the current account decrypted it in this session. */
  value(handle: Hex): bigint | undefined;
  /** The session a player's action starts in: taken when the player clicks, before anything is awaited. */
  begin(): Session;
  /**
   * Decrypts `handles` for the session's account. Interactive, it asks the wallet for a permit first if none covers
   * Garden; quiet, it never does, and fails with `PermitNeededError` instead. Resolves with the values, which every
   * reader then sees; fails with `ScopeChangedError` once the wallet has changed since `session` began.
   */
  reveal(
    session: Session,
    handles: readonly Hex[],
    onStep: (step: RevealStep) => void,
    mode?: "interactive" | "quiet",
  ): Promise<ReadonlyMap<Hex, bigint>>;
}

/** A moment of one wallet: the account, chain and Garden, and how many times the wallet had changed until then. */
export interface Session {
  scope: string | undefined;
  generation: number;
}

/**
 * Where a decryption stands: the wallet signing the permit, the relayer answering, or a wait before asking again for a
 * value the network has not computed yet.
 */
export type RevealStep = { step: "permit" } | { step: "decrypting" } | { step: "waiting"; seconds: number };

/** The wallet changed while a decryption was under way: its values were for another session, and are dropped. */
export class ScopeChangedError extends Error {
  override name = "ScopeChangedError";
  constructor() {
    super("l'account o la rete sono cambiati durante la decifratura");
  }
}

/** A quiet decryption found no permit covering Garden: only a click may ask the wallet for one. */
export class PermitNeededError extends Error {
  override name = "PermitNeededError";
  constructor() {
    super("serve un nuovo permesso di decifratura");
  }
}

/** How long a decryption permit lasts, in days (`permitTTL`, providers.tsx). The page says so where it asks for one. */
export const PERMIT_DAYS = 1;

const SecretsContext = createContext<Secrets | null>(null);

interface Store {
  scope: string | undefined;
  values: ReadonlyMap<Hex, bigint>;
}

/** The account, chain and Garden that values belong to, or undefined when there is no account to decrypt for. */
function scopeOf(status: string, account: Address | undefined, chainId: number | undefined): string | undefined {
  if (status !== "connected" || account === undefined || chainId !== appChain.id || gardenAddress === undefined) {
    return undefined;
  }
  return `${chainId}:${account.toLowerCase()}:${gardenAddress.toLowerCase()}`;
}

export function SecretsProvider({ children }: { children: ReactNode }) {
  const sdk = useZamaSDK();
  const config = useConfig();
  const { address, chainId, status } = useAccount();
  const scope = scopeOf(status, address, chainId);
  // Read by work that outlives the render it started in, to tell whether the wallet it decrypted for is still there.
  const currentScope = useRef(scope);
  currentScope.current = scope;
  // Every change of the wallet's account, chain or connection, counted as wagmi reports it, so that a switch from A to
  // B and back to A still ends what A had under way: the SDK wiped A's permit on the way (providers.tsx).
  const generation = useRef(0);
  useEffect(
    () =>
      watchAccount(config, {
        onChange(account, previous) {
          const changed =
            account.address !== previous.address ||
            account.chainId !== previous.chainId ||
            account.status !== previous.status;
          if (changed) generation.current += 1;
        },
      }),
    [config],
  );
  // One permit prompt at a time for a session, shared by every card that asks while it is open.
  const granting = useRef<{ generation: number; promise: Promise<void> }>();
  const [store, setStore] = useState<Store>({ scope, values: new Map() });

  // Drop everything when the account, the chain or Garden changes. `value` already ignores another scope's values, so
  // nothing of the previous account shows between this render and the effect.
  useEffect(() => {
    setStore((current) => (current.scope === scope ? current : { scope, values: new Map() }));
  }, [scope]);

  const value = useCallback(
    (handle: Hex) => (scope !== undefined && store.scope === scope ? store.values.get(handle) : undefined),
    [scope, store],
  );

  const begin = useCallback((): Session => ({ scope: currentScope.current, generation: generation.current }), []);

  const reveal = useCallback(
    async (
      session: Session,
      handles: readonly Hex[],
      onStep: (step: RevealStep) => void,
      mode: "interactive" | "quiet" = "interactive",
    ) => {
      const garden = gardenAddress;
      const alive = () =>
        session.scope !== undefined &&
        session.scope === currentScope.current &&
        session.generation === generation.current;
      if (!alive() || garden === undefined) throw new ScopeChangedError();

      if (!(await sdk.permits.hasPermit([garden]))) {
        if (mode === "quiet") throw new PermitNeededError();
        if (!alive()) throw new ScopeChangedError();
        onStep({ step: "permit" });
        let pending = granting.current?.generation === session.generation ? granting.current.promise : undefined;
        if (!pending) {
          pending = sdk.permits.grantPermit([garden]).finally(() => {
            if (granting.current?.promise === pending) granting.current = undefined;
          });
          granting.current = { generation: session.generation, promise: pending };
        }
        await pending;
      }

      onStep({ step: "decrypting" });
      const clear = await decryptWhenReady(async () => {
        // Before every attempt: the wallet may have changed during the wait, and a quiet decryption must find a permit
        // still there. Without one the SDK would ask for a new signature by itself.
        if (!alive()) throw new ScopeChangedError();
        if (mode === "quiet" && !(await sdk.permits.hasPermit([garden]))) throw new PermitNeededError();
        // Again after that read: the wallet may have changed while it ran, and the SDK decrypts for its current one.
        if (!alive()) throw new ScopeChangedError();
        return sdk.decryption.decryptValues(
          handles.map((encryptedValue) => ({ encryptedValue, contractAddress: garden })),
          { timeout: RELAYER_TIMEOUT },
        );
      }, onStep);
      if (!alive()) throw new ScopeChangedError();

      const values = new Map<Hex, bigint>();
      for (const handle of handles) {
        const decrypted = clear[handle];
        // The SDK gives a euint8 as a number and a euint64 as a bigint.
        if (typeof decrypted !== "bigint" && typeof decrypted !== "number") {
          throw new Error(`il relayer non ha restituito un numero per ${handle}`);
        }
        values.set(handle, BigInt(decrypted));
      }
      const at = session.scope;
      setStore((current) =>
        current.scope !== at ? current : { scope: at, values: new Map([...current.values, ...values]) },
      );
      return values;
    },
    [sdk],
  );

  const secrets = useMemo<Secrets>(() => ({ value, begin, reveal }), [value, begin, reveal]);
  return <SecretsContext.Provider value={secrets}>{children}</SecretsContext.Provider>;
}

export function useSecrets(): Secrets {
  const secrets = useContext(SecretsContext);
  if (!secrets) throw new Error("useSecrets needs a SecretsProvider above it.");
  return secrets;
}

/** How long one request to the relayer may take, its own retries included. */
export const RELAYER_TIMEOUT = 2 * 60_000;

/** The waits before asking again for a value the network has not computed yet, in seconds. */
const WAITS = [5, 10, 15, 20, 30, 30] as const;

/**
 * A mined receipt does not mean a result is ready (SEASON0.md §4): on Sepolia the coprocessors compute it after the
 * block, and the relayer answers only once it sees the new grant. T09's round found it ready within a block. So a
 * decryption that fails that way is tried again a few times, with the wait shown, before the error is. The Arena asks
 * the same way for a duel's outcome, which anyone may decrypt (`DuelCard`).
 */
export async function decryptWhenReady<T>(
  request: () => Promise<T>,
  onStep: (step: RevealStep) => void,
  late: (error: unknown) => boolean = () => false,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request();
    } catch (error) {
      const wait = WAITS[attempt];
      if (wait === undefined || !(retryable(error) || late(error))) throw error;
      onStep({ step: "waiting", seconds: wait });
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      onStep({ step: "decrypting" });
    }
  }
}

/**
 * Whether a failed decryption may succeed if asked again, by the SDK's errors (checked with `instanceof`: their names
 * are minified in a build).
 * - The relayer answers HTTP 400 `not_ready_for_decryption` until the coprocessors have computed the value, and
 *   `not_allowed_on_host_acl` until it sees the grant; the SDK turns both into `NoCiphertextError`.
 * - A 503 or a timeout of the relayer, and what the SDK itself marks retryable (a 429, an RPC rate limit).
 * - `NotEntitledError` comes from the SDK's own reading of the ACL, through the app's endpoint, which may answer from a
 *   node a block behind. The card has just read that the account owns the crystal, so a refusal can only be late.
 * A refused signature, a wallet on another chain or a disconnected one never get better by waiting, and neither does a
 * changed wallet or a missing permit.
 */
function retryable(error: unknown): boolean {
  if (error instanceof ScopeChangedError || error instanceof PermitNeededError) return false;
  if (error instanceof NoCiphertextError) {
    const label = relayerLabel(error);
    return label === undefined || NOT_YET.includes(label);
  }
  if (error instanceof NotEntitledError) return true;
  if (error instanceof RelayerRequestFailedError && error.statusCode === 503) return true;
  return isRetryable(error);
}

/**
 * Whether a public decryption failed because the endpoint has not shown the grant yet. Before it asks the relayer, the
 * SDK reads the ACL at the endpoint's latest block, and on a node a block behind the duel the outcome is not yet publicly
 * decryptable: it refuses with "Handle … is not allowed for public decryption". SDK 3.9.0 wraps that in a plain
 * `DecryptionFailedError` that it does not mark retryable, and only the message survives its worker, so the message is
 * what is matched, anywhere in the chain of causes. The page has just read the duel, so a refusal can only be late.
 */
export function publicGrantNotSeen(error: unknown): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if (/not allowed for public decryption/i.test(cause.message)) return true;
  }
  return false;
}

/** The relayer's two answers for a value it cannot decrypt yet. */
const NOT_YET: readonly string[] = ["not_ready_for_decryption", "not_allowed_on_host_acl"];

/** The label of the relayer's answer, which the SDK keeps on the error it wraps, when there is one. */
function relayerLabel(error: Error): string | undefined {
  const cause = error.cause as { relayerApiError?: { label?: unknown } } | undefined;
  const label = cause?.relayerApiError?.label;
  return typeof label === "string" ? label : undefined;
}
