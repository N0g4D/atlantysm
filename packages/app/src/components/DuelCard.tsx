import { useQueryClient } from "@tanstack/react-query";
import { useZamaSDK } from "@zama-fhe/react-sdk";
import { useRef, useState } from "react";
import { parseEventLogs, type Address } from "viem";
import { appChain } from "../chain";
import { useConfig } from "wagmi";
import { gardenAddress } from "../env";
import { describeError, formatCount, formatMoment, fragment, isoOf, revertName } from "../format";
import { gardenAbi } from "../garden/abi";
import { writeProblem } from "../garden/errors";
import {
  gardenKeys,
  readDuel,
  useArenaUpdates,
  type CrystalState,
  type DuelResult,
  type DuelState,
  type GardenParams,
} from "../garden/reads";
import { countsUntil } from "../garden/seasons";
import { sendToGarden, type WriteStep } from "../garden/write";
import { decryptWhenReady, publicGrantNotSeen, RELAYER_TIMEOUT } from "../secrets";
import { CrystalChip } from "./CrystalChip";
import "./DuelCard.css";

type PublishState =
  | { step: "idle" }
  | { step: "reading" }
  | { step: "decrypting" }
  | { step: "waiting"; seconds: number }
  | { step: WriteStep }
  | { step: "failed"; error: Error };

/** What the page knows of a published duel's result: read from `DuelPublished`, or not yet. */
export interface ResultRead {
  result: DuelResult | undefined;
  error: Error | undefined;
  retry: () => void;
}

/**
 * A duel (RULES.md §7): its two crystals, sealed unless the viewer has decrypted them, the stake and its season.
 * - Waiting for its result: the moment until which a publication counts for its season (RULES.md §8), and the way to
 *   publish it. Anyone may: the page asks Zama's relayer for the outcome, which Garden made publicly decryptable, with
 *   the KMS proof that `publish` checks against the handle Garden stored.
 * - Published: who won and who lost, which is all a duel reveals.
 */
export function DuelCard({
  duel,
  player,
  connected,
  mine,
  params,
  now,
  result,
  stays,
  onSettled,
}: {
  duel: DuelState;
  /** The connected account on the app's chain, if any: publishing is a transaction. */
  player: Address | undefined;
  /** Whether a wallet is connected, if on another chain: the card then says to change chain, not to connect. */
  connected: boolean;
  /** The viewer's crystals, by id: their element shows when the viewer has decrypted it. */
  mine: ReadonlyMap<bigint, CrystalState>;
  params: GardenParams | undefined;
  now: bigint | undefined;
  /** For a published duel: its result as read so far. */
  result: ResultRead | undefined;
  /**
   * Whether the card stays in its list once the duel is published: a duel of the player's does, with its result; any
   * other leaves the list of those waiting, and the page moves the focus to that list's title.
   */
  stays: boolean;
  /** The duel is published: by this card, with its result, or by someone else before it (`undefined`). */
  onSettled: (duel: DuelState, result: DuelResult | undefined) => void;
}) {
  const config = useConfig();
  const sdk = useZamaSDK();
  const queryClient = useQueryClient();
  const arena = useArenaUpdates();
  const [state, setState] = useState<PublishState>({ step: "idle" });
  const heading = useRef<HTMLHeadingElement>(null);
  const article = useRef<HTMLElement>(null);
  const headingId = `duello-${duel.id}`;
  // One publication at a time. The disabled button stops a second click once React has drawn it, which can come after
  // a second click in the same task: this guard does not wait for that.
  const acting = useRef(false);

  const deadline = params ? countsUntil(params, duel.season) : undefined;
  const late = deadline !== undefined && now !== undefined && now >= deadline;
  const busy = state.step !== "idle" && state.step !== "failed";
  const creator = mine.get(duel.creatorCrystal);
  const challenger = mine.get(duel.challengerCrystal);

  /** Moves the focus to the card's title, but only if the player is still on this card. */
  function focusTitle(): void {
    const focused = document.activeElement;
    if (focused === null || focused === document.body || article.current?.contains(focused)) heading.current?.focus();
  }

  async function publish(): Promise<void> {
    if (!player || gardenAddress === undefined || acting.current) return;
    acting.current = true;
    setState({ step: "reading" });
    try {
      // The outcome's handle is read from Garden, as `publish` will check it: never one the page kept.
      const stored = await readDuel(config, duel.id);
      if (stored.published) {
        // Someone else published it since the list was read: the list says so at its next read, and the page now.
        await queryClient.invalidateQueries({ queryKey: gardenKeys.duels, exact: true });
        setState({ step: "idle" });
        onSettled(duel, undefined);
        if (stays) focusTitle();
        return;
      }
      setState({ step: "decrypting" });
      // On Sepolia the coprocessors compute the outcome after the duel's block, and the relayer answers only once it
      // is ready; the SDK's own read of the ACL may also come from a node behind the duel. Both are asked again a few
      // times, with the wait shown (secrets.tsx).
      const outcome = await decryptWhenReady(
        () => sdk.decryption.decryptPublicValues([stored.creatorWins], { timeout: RELAYER_TIMEOUT }),
        (step) =>
          setState(step.step === "waiting" ? { step: "waiting", seconds: step.seconds } : { step: "decrypting" }),
        publicGrantNotSeen,
      );
      const creatorWon = outcome.clearValues[stored.creatorWins];
      if (typeof creatorWon !== "boolean") throw new Error("il relayer non ha restituito l'esito del duello");

      const receipt = await sendToGarden(
        config,
        gardenAddress,
        player,
        { functionName: "publish", args: [duel.id, creatorWon, outcome.decryptionProof] },
        (step) => setState({ step }),
      );
      const [published] = parseEventLogs({ abi: gardenAbi, eventName: "DuelPublished", logs: receipt.logs });
      const settled: DuelResult = published
        ? { winner: published.args.winner, loser: published.args.loser }
        : creatorWon
          ? { winner: duel.creatorCrystal, loser: duel.challengerCrystal }
          : { winner: duel.challengerCrystal, loser: duel.creatorCrystal };
      setState({ step: "idle" });
      // The receipt is the authority: the duel is published now, whatever the endpoint answers next.
      await arena.published(receipt.blockNumber, duel.id, settled);
      onSettled(duel, settled);
      // The button the player pressed is gone with the pending state: the focus goes to the duel's title, if the card
      // stays; otherwise the page has moved it to the list's.
      if (stays) focusTitle();
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      // Published by someone else between the read and the call: as if the read had found it so.
      if (revertName(failure) === "AlreadyPublished") {
        void queryClient.invalidateQueries({ queryKey: gardenKeys.duels, exact: true });
        setState({ step: "idle" });
        onSettled(duel, undefined);
        if (stays) focusTitle();
        return;
      }
      setState({ step: "failed", error: failure });
    } finally {
      acting.current = false;
    }
  }

  return (
    <article ref={article} className="card duel-card" aria-labelledby={headingId}>
      <header className="duel-card__header">
        <p className="eyebrow">Stagione {formatCount(duel.season)}</p>
        <h3 id={headingId} ref={heading} tabIndex={-1}>
          Duello <span className="figure">n. {formatCount(duel.id)}</span>
        </h3>
      </header>

      <div className="duel-card__crystals">
        <CrystalChip
          tokenId={duel.creatorCrystal}
          element={creator?.handles.element}
          note={side(
            "ha aperto la sfida",
            creator !== undefined,
            duel.published ? result?.result : undefined,
            duel.creatorCrystal,
          )}
        />
        <p className="duel-card__versus" aria-hidden="true">
          contro
        </p>
        <CrystalChip
          tokenId={duel.challengerCrystal}
          element={challenger?.handles.element}
          note={side(
            "è entrato",
            challenger !== undefined,
            duel.published ? result?.result : undefined,
            duel.challengerCrystal,
          )}
        />
      </div>

      <dl className="arena-facts">
        <div>
          <dt>Posta</dt>
          <dd>{formatCount(duel.stake)} MANA</dd>
        </div>
      </dl>

      {duel.published ? (
        <Outcome result={result} mine={(tokenId) => mine.has(tokenId)} />
      ) : (
        <div className="duel-card__pending">
          {deadline !== undefined &&
            (late ? (
              <p className="duel-card__deadline">
                Il termine per la stagione {formatCount(duel.season)} è scaduto alle{" "}
                <time dateTime={isoOf(deadline)}>{formatMoment(deadline, "down")}</time>: pubblicato ora, il risultato
                conta solo nei record dei due cristalli.
              </p>
            ) : (
              <p className="duel-card__deadline">
                Conta per la stagione {formatCount(duel.season)} se il risultato è pubblicato prima delle{" "}
                <time dateTime={isoOf(deadline)}>{formatMoment(deadline, "down")}</time>.
              </p>
            ))}
          {player ? (
            <div className="actions" aria-live="polite">
              <button type="button" onClick={() => void publish()} disabled={busy}>
                {publishLabel(state)}
              </button>
              {state.step === "waiting" && (
                <p className="pending">Il risultato non è ancora pronto: nuovo tentativo tra {state.seconds} s.</p>
              )}
              {state.step === "failed" && <p role="alert">{publishProblem(state.error)}</p>}
            </div>
          ) : (
            <p className="muted">
              {connected ? `Passa a ${appChain.name}` : "Collega il wallet"} per pubblicarlo: chiunque può farlo.
            </p>
          )}
        </div>
      )}
    </article>
  );
}

/** A crystal's part in the duel, and whose it is: "tuo · ha vinto". */
function side(role: string, mine: boolean, result: DuelResult | undefined, tokenId: bigint): string {
  const outcome = result === undefined ? role : result.winner === tokenId ? "ha vinto" : "ha perso";
  return mine ? `tuo · ${outcome}` : outcome;
}

/** Who won a published duel, from the viewer's side when one of the crystals is its own. */
function Outcome({ result, mine }: { result: ResultRead | undefined; mine: (tokenId: bigint) => boolean }) {
  if (!result?.result) {
    return result?.error ? (
      <div className="actions">
        <p role="alert">
          Il risultato è pubblicato, ma non si è potuto leggere: {fragment(describeError(result.error))}.
        </p>
        <button type="button" className="secondary" onClick={result.retry}>
          Riprova
        </button>
      </div>
    ) : (
      <p className="pending">Lettura del risultato…</p>
    );
  }
  const { winner, loser } = result.result;
  const text =
    mine(winner) && !mine(loser)
      ? `Il tuo cristallo n. ${formatCount(winner)} ha vinto il duello.`
      : mine(loser) && !mine(winner)
        ? `Il tuo cristallo n. ${formatCount(loser)} ha perso il duello.`
        : `Ha vinto il cristallo n. ${formatCount(winner)}.`;
  return <p className="duel-card__outcome">{text}</p>;
}

function publishLabel(state: PublishState): string {
  switch (state.step) {
    case "reading":
      return "Lettura del duello…";
    case "decrypting":
      return "Decifratura del risultato…";
    case "waiting":
      return "Attesa della decifratura…";
    case "checking":
      return "Verifica…";
    case "confirming":
      return "Conferma nel wallet…";
    case "mining":
      return "Pubblicazione: attesa del blocco…";
    default:
      return "Pubblica il risultato";
  }
}

/** Why a publication failed: the relayer, the wallet or Garden. */
function publishProblem(error: Error): string {
  return writeProblem("Pubblicazione non riuscita", error, { costs: "il gas" });
}
