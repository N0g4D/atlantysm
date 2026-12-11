import { useEffect, useRef, useState } from "react";
import { appChain } from "../chain";
import { parseEventLogs, type Address } from "viem";
import { useConfig } from "wagmi";
import { gardenAddress } from "../env";
import { counted, formatCount, formatMoment, isoOf } from "../format";
import { gardenAbi } from "../garden/abi";
import { writeProblem } from "../garden/errors";
import { useArenaUpdates, type CrystalState, type DuelState, type GardenParams, type OpenLobby } from "../garden/reads";
import { sendToGarden, type WriteStep } from "../garden/write";
import { Link, PATHS } from "../router";
import { useSecrets } from "../secrets";
import { CrystalChip } from "./CrystalChip";
import { crystalLabel } from "./crystalLabel";
import "./LobbyCard.css";

type Action = "join" | "cancel";

type LobbyState =
  | { step: "idle" }
  | { step: "choosing" }
  | { step: WriteStep; action: Action }
  | { step: "failed"; action: Action; error: Error };

/**
 * An open lobby (RULES.md §7): the crystal waiting in it, sealed unless the viewer has decrypted it, the public stake,
 * and the crystal's public record, which is all anyone else knows of it.
 * - Another player's lobby can be joined with one of the viewer's crystals that is not waiting. The duel is fought at
 *   once, so the choice is asked for first, and confirmed with a second click.
 * - The viewer's own lobby can be cancelled once its timeout has passed, by the chain's time (`now`).
 */
export function LobbyCard({
  lobby,
  player,
  connected,
  free,
  params,
  now,
  onCancelled,
  onFought,
}: {
  lobby: OpenLobby;
  /** The connected account on the app's chain, if any: without one the card shows the lobby and nothing to do. */
  player: Address | undefined;
  /** Whether a wallet is connected, if on another chain: the card then says to change chain, not to connect. */
  connected: boolean;
  /** The player's crystals that are not waiting in a lobby, or undefined while they are read. */
  free: readonly CrystalState[] | undefined;
  params: GardenParams | undefined;
  now: bigint | undefined;
  onCancelled: (lobby: OpenLobby) => void;
  onFought: (duel: DuelState) => void;
}) {
  const config = useConfig();
  const secrets = useSecrets();
  const arena = useArenaUpdates();
  const [state, setState] = useState<LobbyState>({ step: "idle" });
  const [chosen, setChosen] = useState<string>();
  const headingId = `sfida-${lobby.id}`;
  const enter = useRef<HTMLButtonElement>(null);
  const select = useRef<HTMLSelectElement>(null);
  // One action at a time, as on a crystal's card.
  const acting = useRef(false);

  const mine = player !== undefined && lobby.owner.toLowerCase() === player.toLowerCase();
  const cancelFrom = params ? lobby.openedAt + params.lobbyTimeout : undefined;
  const cancellable = cancelFrom !== undefined && now !== undefined && now >= cancelFrom;
  const busy = state.step === "checking" || state.step === "confirming" || state.step === "mining";
  const action = "action" in state ? state.action : undefined;
  // A join under way, or one that failed, keeps the choice open, with what it has to say.
  const choosing = state.step === "choosing" || action === "join";
  const choice = free?.find((crystal) => crystal.tokenId.toString() === chosen) ?? free?.[0];

  // The focus follows the question: on the choice when it opens, back on Entra when it closes.
  const wasChoosing = useRef(false);
  useEffect(() => {
    if (choosing && !wasChoosing.current) select.current?.focus();
    else if (!choosing && wasChoosing.current) enter.current?.focus();
    wasChoosing.current = choosing;
  }, [choosing]);

  async function join(): Promise<void> {
    if (!player || !choice || gardenAddress === undefined || acting.current) return;
    acting.current = true;
    const tokenId = choice.tokenId;
    try {
      const receipt = await sendToGarden(
        config,
        gardenAddress,
        player,
        { functionName: "joinLobby", args: [lobby.id, tokenId] },
        (step) => setState({ step, action: "join" }),
      );
      const [fought] = parseEventLogs({ abi: gardenAbi, eventName: "DuelFought", logs: receipt.logs });
      if (!fought) throw new Error("la ricevuta non riporta il duello");
      const duel: DuelState = {
        id: fought.args.duelId,
        creatorCrystal: fought.args.creatorCrystal,
        challengerCrystal: fought.args.challengerCrystal,
        season: fought.args.season,
        stake: lobby.stake,
        published: false,
      };
      // The receipt is the authority: the lobby leaves the list and the duel joins the player's now.
      await arena.fought(receipt.blockNumber, lobby.id, duel);
      onFought(duel);
    } catch (error) {
      setState({ step: "failed", action: "join", error: asError(error) });
    } finally {
      acting.current = false;
    }
  }

  async function cancel(): Promise<void> {
    if (!player || gardenAddress === undefined || acting.current) return;
    acting.current = true;
    try {
      const receipt = await sendToGarden(
        config,
        gardenAddress,
        player,
        { functionName: "cancelLobby", args: [lobby.id] },
        (step) => setState({ step, action: "cancel" }),
      );
      await arena.cancelled(receipt.blockNumber, lobby.id, lobby.crystal);
      onCancelled(lobby);
    } catch (error) {
      setState({ step: "failed", action: "cancel", error: asError(error) });
    } finally {
      acting.current = false;
    }
  }

  return (
    <article className="card lobby-card" aria-labelledby={headingId}>
      <header className="lobby-card__header">
        <h3 id={headingId}>
          Sfida <span className="figure">n. {formatCount(lobby.id)}</span>
        </h3>
        {mine && <p className="lobby-card__mine">La tua sfida</p>}
      </header>
      <CrystalChip tokenId={lobby.crystal} element={lobby.element} note={mine ? "tuo" : undefined} />
      <dl className="arena-facts">
        <div>
          <dt>Posta</dt>
          <dd>{formatCount(lobby.stake)} MANA</dd>
        </div>
        <div>
          {/* Garden counts a duel in the record only once its result is published. */}
          <dt>Risultati pubblicati</dt>
          <dd>
            {lobby.wins + lobby.losses === 0
              ? "nessuno"
              : `${counted(lobby.wins, "vittoria", "vittorie")}, ${counted(lobby.losses, "sconfitta", "sconfitte")}`}
          </dd>
        </div>
      </dl>

      {mine ? (
        <div className="actions" aria-live="polite">
          {cancellable ? (
            <button type="button" onClick={() => void cancel()} disabled={busy}>
              {state.step === "checking"
                ? "Verifica…"
                : state.step === "confirming"
                  ? "Conferma nel wallet…"
                  : state.step === "mining"
                    ? "Annullamento: attesa del blocco…"
                    : "Annulla la sfida"}
            </button>
          ) : (
            cancelFrom !== undefined && (
              <p className="muted">
                Se nessuno entra, potrai annullarla dalle{" "}
                <time dateTime={isoOf(cancelFrom)}>{formatMoment(cancelFrom, "up")}</time>.
              </p>
            )
          )}
          {state.step === "failed" && state.action === "cancel" && (
            <p role="alert">{writeProblem("Annullamento non riuscito", state.error, { costs: "il gas" })}</p>
          )}
        </div>
      ) : !player ? (
        <p className="muted">
          {connected ? `Passa a ${appChain.name}` : "Collega il wallet"} per entrare con un tuo cristallo.
        </p>
      ) : choosing ? (
        <div className="lobby-card__join">
          {free === undefined ? (
            <p className="pending">Lettura dei tuoi cristalli…</p>
          ) : free.length === 0 ? (
            <p>
              Non hai cristalli liberi per entrare: forgiane uno in <Link to={PATHS.crystals}>I tuoi cristalli</Link>.
            </p>
          ) : (
            <>
              <label className="field">
                <span className="field__label">Con quale cristallo entri?</span>
                <select
                  ref={select}
                  value={choice?.tokenId.toString()}
                  onChange={(event) => setChosen(event.target.value)}
                  disabled={busy}
                >
                  {free.map((crystal) => (
                    <option key={crystal.tokenId.toString()} value={crystal.tokenId.toString()}>
                      {crystalLabel(crystal, secrets)}
                    </option>
                  ))}
                </select>
              </label>
              <p className="muted">
                Il duello si combatte subito. Il tuo cristallo mette in palio {formatCount(lobby.stake)} MANA se il suo
                MANA li copre, e il risultato conta quando qualcuno lo pubblica.
              </p>
            </>
          )}
          <div className="actions" aria-live="polite">
            {free !== undefined && free.length > 0 && (
              <button type="button" onClick={() => void join()} disabled={busy}>
                {state.step === "checking"
                  ? "Verifica…"
                  : state.step === "confirming"
                    ? "Conferma nel wallet…"
                    : state.step === "mining"
                      ? "Duello: attesa del blocco…"
                      : "Combatti"}
              </button>
            )}
            <button type="button" className="secondary" onClick={() => setState({ step: "idle" })} disabled={busy}>
              Indietro
            </button>
            {state.step === "failed" && state.action === "join" && (
              <p role="alert">
                {writeProblem("Duello non riuscito", state.error, {
                  costs: "il gas",
                  refusals: { CrystalWaiting: "Il tuo cristallo aspetta già in un'altra sfida." },
                })}
              </p>
            )}
          </div>
        </div>
      ) : free !== undefined && free.length === 0 ? (
        // Offered only with a crystal to bring: the choice that follows always has one to focus.
        <p className="muted">
          Per entrare ti serve un cristallo che non aspetti già in una sfida: forgiane uno in{" "}
          <Link to={PATHS.crystals}>I tuoi cristalli</Link>.
        </p>
      ) : (
        <div className="actions">
          <button
            ref={enter}
            type="button"
            onClick={() => setState({ step: "choosing" })}
            disabled={free === undefined}
          >
            {free === undefined ? "Lettura dei tuoi cristalli…" : "Entra nella sfida"}
          </button>
        </div>
      )}
    </article>
  );
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
