import { useRef, useState } from "react";
import { parseEventLogs, type Address } from "viem";
import { useConfig } from "wagmi";
import { appChain } from "../chain";
import { gardenAddress } from "../env";
import { formatCount, formatRemaining, revertName } from "../format";
import { gardenAbi } from "../garden/abi";
import { writeProblem } from "../garden/errors";
import {
  readSeasonClosed,
  useSeasonUpdates,
  type CrystalState,
  type GardenParams,
  type SeasonRanking,
} from "../garden/reads";
import { countsUntil, type SeasonPhase } from "../garden/seasons";
import { RevertedOnChainError, sendToGarden, type WriteStep } from "../garden/write";
import { Link, PATHS } from "../router";
import { Podium } from "./Podium";
import { Moment } from "./Stat";
import "./SeasonCard.css";

/** Where a season stands: one of the phases of a season nobody has closed (seasons.ts), or closed for good. */
export type SeasonState = SeasonPhase | "closed";

const LABELS: Record<SeasonState, string> = {
  running: "In corso",
  counting: "Finita",
  closable: "Da chiudere",
  closed: "Chiusa",
};

type CloseState = { step: "idle" } | { step: WriteStep } | { step: "failed"; error: Error };

/**
 * A season (RULES.md §8): its number, where it stands, and its top three.
 * - In progress: the ranking so far, which every result published in time changes.
 * - Ended, with its results still counting: until when, by the chain's time. Nobody can close it before.
 * - Ended, with a final ranking: the way to close it. Anyone may, and whoever does, the same crystals take the same
 *   shares; the call computes them on the encrypted centre, and the page learns only that it happened. It cannot tell
 *   which of the ranked crystals still exist, so its words promise a share only to those that do.
 * - Closed: its top three, as Garden keeps them.
 */
export function SeasonCard({
  ranking,
  state,
  params,
  now,
  player,
  connected,
  owned,
  mine,
  onClosed,
}: {
  ranking: SeasonRanking;
  state: SeasonState;
  params: GardenParams;
  /** The chain's time, which says how long the season's results still count. */
  now: bigint;
  /** The connected account on the app's chain, if any: closing is a transaction. */
  player: Address | undefined;
  /** Whether a wallet is connected, if on another chain: the card then says to change chain, not to connect. */
  connected: boolean;
  owned: ReadonlySet<bigint>;
  mine: ReadonlyMap<bigint, CrystalState>;
  /**
   * The season is closed: by this card, with the crystals of its top three as the receipt lists them, or by someone
   * else before it (`undefined`).
   */
  onClosed: (season: bigint, paid: readonly bigint[] | undefined) => void;
}) {
  const config = useConfig();
  const seasons = useSeasonUpdates();
  const [close, setClose] = useState<CloseState>({ step: "idle" });
  // One close at a time. The disabled button stops a second click once React has drawn it, which can come after a
  // second click in the same task: this guard does not wait for that.
  const acting = useRef(false);

  const { season, top } = ranking;
  const headingId = `stagione-${season}`;
  const ranked = top.length > 0;
  const busy = close.step === "checking" || close.step === "confirming" || close.step === "mining";

  async function closeIt(): Promise<void> {
    if (!player || gardenAddress === undefined || acting.current) return;
    acting.current = true;
    try {
      const receipt = await sendToGarden(
        config,
        gardenAddress,
        player,
        { functionName: "closeSeason", args: [season] },
        (step) => setClose({ step }),
      );
      const [closed] = parseEventLogs({ abi: gardenAbi, eventName: "SeasonClosed", logs: receipt.logs });
      // The top three as the close found them. Without its event, which a close always emits, as the card showed them:
      // the ranking was final.
      const paid = closed
        ? [closed.args.first, closed.args.second, closed.args.third].filter((tokenId) => tokenId !== 0n)
        : top.map((place) => place.crystal);
      setClose({ step: "idle" });
      // The receipt is the authority: the season is closed now, whatever the endpoint answers next.
      await seasons.closed(receipt.blockNumber, season, paid);
      onClosed(season, paid);
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      // Closed by someone else since the rankings were read. Garden says so in one of two ways: it refuses the
      // simulation (`AlreadyClosed`); or, when the other close is mined between the simulation and this transaction,
      // it refuses this one on chain, and the season reads closed at that block. Either way it is closed for good: the
      // page writes that down as it would a receipt, and says that someone else closed it.
      const closedElsewhere =
        revertName(failure) === "AlreadyClosed" ||
        (failure instanceof RevertedOnChainError &&
          (await readSeasonClosed(config, season, failure.receipt.blockNumber)));
      if (closedElsewhere) {
        setClose({ step: "idle" });
        await seasons.closedElsewhere(season);
        onClosed(season, undefined);
        return;
      }
      setClose({ step: "failed", error: failure });
    } finally {
      acting.current = false;
    }
  }

  return (
    <article className="card season-card" aria-labelledby={headingId}>
      <header className="season-card__header">
        <p className="eyebrow">{LABELS[state]}</p>
        <h3 id={headingId}>
          Stagione <span className="figure">n. {formatCount(season)}</span>
        </h3>
      </header>

      <Podium
        top={top}
        owned={owned}
        mine={mine}
        none={
          state === "running" || state === "counting"
            ? "Finora nessun risultato conta per questa stagione."
            : "Nessun risultato ha contato per questa stagione."
        }
      />

      {state === "counting" && (
        <div className="season-card__close">
          <p>
            I risultati dei suoi duelli contano ancora se pubblicati prima delle{" "}
            <Moment at={countsUntil(params, season)} round="down" /> (tra{" "}
            {formatRemaining(countsUntil(params, season) - now).words}): li pubblica chiunque, dall'
            <Link to={PATHS.arena}>Arena</Link>. Da allora la classifica è definitiva, e la stagione si può chiudere.
          </p>
        </div>
      )}

      {state === "closable" && (
        <div className="season-card__close">
          <p>
            {ranked
              ? "La classifica è definitiva. Chiudere la stagione accredita a ogni cristallo in classifica che esiste ancora la quota del suo posto, cifrata; il resto del centro passa a quello della stagione in corso."
              : "Chiuderla non assegna quote: ciò che resta nel suo centro passa a quello della stagione in corso."}
          </p>
          {player ? (
            <div className="actions" aria-live="polite">
              {/* A close that pays the top three is the card's main action; one that pays nobody steps back. */}
              <button
                type="button"
                className={ranked ? undefined : "secondary"}
                onClick={() => void closeIt()}
                disabled={busy}
              >
                {close.step === "checking"
                  ? "Verifica…"
                  : close.step === "confirming"
                    ? "Conferma nel wallet…"
                    : close.step === "mining"
                      ? "Chiusura: attesa del blocco…"
                      : "Chiudi la stagione"}
              </button>
              {close.step === "failed" && (
                <p role="alert">{writeProblem("Chiusura non riuscita", close.error, { costs: "il gas" })}</p>
              )}
            </div>
          ) : (
            <p className="muted">
              {connected ? `Passa a ${appChain.name}` : "Collega il wallet"} per chiuderla: chiunque può farlo.
            </p>
          )}
        </div>
      )}
    </article>
  );
}
