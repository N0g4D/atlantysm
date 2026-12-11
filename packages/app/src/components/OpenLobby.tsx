import { useRef, useState, type FormEvent } from "react";
import { parseEventLogs, type Address } from "viem";
import { useConfig } from "wagmi";
import { gardenAddress } from "../env";
import { formatCount, formatDuration } from "../format";
import { gardenAbi } from "../garden/abi";
import { writeProblem } from "../garden/errors";
import { useArenaUpdates, type CrystalState, type GardenParams } from "../garden/reads";
import { sendToGarden, type WriteStep } from "../garden/write";
import { Link, PATHS } from "../router";
import { useSecrets } from "../secrets";
import { crystalLabel } from "./crystalLabel";
import "./OpenLobby.css";

type OpenState =
  | { step: "idle" }
  | { step: WriteStep }
  | { step: "invalid"; message: string }
  | { step: "failed"; error: Error };

/**
 * Opening a lobby (RULES.md §7): one of the player's crystals that is not already waiting, and a public stake within
 * Garden's bounds, read from Garden (DESIGN.md §8). The crystal puts the stake up now if its MANA covers it; Garden
 * decides that in secret, and the page can say it only from a balance the player has decrypted.
 */
export function OpenLobby({
  player,
  crystals,
  params,
  stalled,
  onOpened,
}: {
  player: Address;
  /** The player's crystals, or undefined while they are read. */
  crystals: readonly CrystalState[] | undefined;
  params: GardenParams | undefined;
  /** A read this card waits on failed: the page says so, with a way to read it again, and the card stops saying it waits. */
  stalled: boolean;
  onOpened: (lobbyId: bigint | undefined, tokenId: bigint, stake: bigint) => void;
}) {
  const config = useConfig();
  const secrets = useSecrets();
  const arena = useArenaUpdates();
  const [chosen, setChosen] = useState<string>();
  const [stakeText, setStakeText] = useState<string>();
  const [state, setState] = useState<OpenState>({ step: "idle" });
  const busy = state.step === "checking" || state.step === "confirming" || state.step === "mining";
  // One lobby at a time. The disabled button stops a second click once React has drawn it, which can come after a
  // second click in the same task: this guard does not wait for that.
  const inFlight = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const free = crystals?.filter((crystal) => crystal.openLobby === 0n) ?? [];
  const choice = free.find((crystal) => crystal.tokenId.toString() === chosen) ?? free[0];
  const stakeValue = stakeText ?? params?.minStake.toString() ?? "";
  const stake = /^\d+$/.test(stakeValue.trim()) ? BigInt(stakeValue.trim()) : undefined;

  // Only the owner reads its crystal's MANA, and only once decrypted: then the page can say whether it covers the stake.
  const credited = choice ? secrets.value(choice.handles.mana) : undefined;
  const balance = credited !== undefined && choice ? credited + choice.pendingMana : undefined;

  async function open(event: FormEvent) {
    event.preventDefault();
    if (!params || !choice || gardenAddress === undefined || inFlight.current) return;
    if (stake === undefined || stake < params.minStake || stake > params.maxStake) {
      setState({
        step: "invalid",
        message: `La posta va da ${formatCount(params.minStake)} a ${formatCount(params.maxStake)} MANA, in numeri interi.`,
      });
      return;
    }
    inFlight.current = true;
    const tokenId = choice.tokenId;
    // The player's last free crystal takes the form with it once it waits: the focus then goes to the card's title.
    const last = free.length === 1;
    try {
      const receipt = await sendToGarden(
        config,
        gardenAddress,
        player,
        { functionName: "openLobby", args: [tokenId, stake] },
        (step) => setState({ step }),
      );
      const [opened] = parseEventLogs({ abi: gardenAbi, eventName: "LobbyOpened", logs: receipt.logs });
      setState({ step: "idle" });
      // The receipt is the authority: the crystal waits in its lobby now, whatever the endpoint answers next.
      await arena.opened(receipt.blockNumber, tokenId, opened?.args.lobbyId);
      onOpened(opened?.args.lobbyId, tokenId, stake);
      if (last) heading.current?.focus();
    } catch (error) {
      setState({ step: "failed", error: error instanceof Error ? error : new Error(String(error)) });
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <section className="card open-lobby" aria-labelledby="apri">
      <p className="eyebrow">Una nuova sfida</p>
      <h2 id="apri" ref={heading} tabIndex={-1}>
        Apri una sfida
      </h2>
      {params ? (
        <>
          <p>
            Scegli un tuo cristallo e una posta pubblica, da {formatCount(params.minStake)} a{" "}
            {formatCount(params.maxStake)} MANA. Il cristallo la mette in palio ora, se il suo MANA la copre, e chi
            entra fa lo stesso. Vincono l'elemento e il livello, mai il MANA; la posta passa al vincitore solo se
            l'hanno coperta entrambi, altrimenti ognuno tiene la sua.
          </p>
          <p className="muted">
            Finché la sfida è aperta il cristallo non si può frantumare né cedere. Se nessuno entra puoi annullarla dopo{" "}
            {formatDuration(params.lobbyTimeout)}; finché non la annulli, chiunque può entrare.
          </p>
        </>
      ) : (
        !stalled && <p className="pending">Lettura dei limiti della posta…</p>
      )}

      {crystals === undefined ? (
        !stalled && <p className="pending">Lettura dei tuoi cristalli…</p>
      ) : !params ? null : crystals.length === 0 ? (
        <p>
          Non hai ancora cristalli: forgiane uno in <Link to={PATHS.crystals}>I tuoi cristalli</Link>.
        </p>
      ) : free.length === 0 ? (
        <p>Tutti i tuoi cristalli aspettano già in una sfida.</p>
      ) : (
        <form className="open-lobby__form" onSubmit={(event) => void open(event)} noValidate>
          <label className="field">
            <span className="field__label">Cristallo</span>
            <select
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
          <label className="field">
            <span className="field__label">Posta in MANA</span>
            <input
              type="number"
              inputMode="numeric"
              min={params?.minStake.toString()}
              max={params?.maxStake.toString()}
              step={1}
              value={stakeValue}
              onChange={(event) => {
                setStakeText(event.target.value);
                if (state.step === "invalid") setState({ step: "idle" });
              }}
              disabled={busy}
            />
          </label>
          <div className="actions" aria-live="polite">
            <button type="submit" disabled={busy}>
              {state.step === "checking"
                ? "Verifica…"
                : state.step === "confirming"
                  ? "Conferma nel wallet…"
                  : state.step === "mining"
                    ? "Apertura: attesa del blocco…"
                    : "Apri la sfida"}
            </button>
            {balance !== undefined && stake !== undefined && balance < stake && (
              <p className="muted">
                Il cristallo ha {formatCount(balance)} MANA: per ora non copre la posta, e se la sfida si combatte la
                posta non si sposta.
              </p>
            )}
            {state.step === "invalid" && <p role="alert">{state.message}</p>}
            {state.step === "failed" && (
              <p role="alert">
                {writeProblem("Apertura non riuscita", state.error, {
                  costs: "il gas",
                  refusals: { CrystalWaiting: "Il cristallo aspetta già in un'altra sfida." },
                })}
              </p>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
