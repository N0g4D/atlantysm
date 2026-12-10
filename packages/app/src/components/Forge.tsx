import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { parseEventLogs, type Address } from "viem";
import { useConfig } from "wagmi";
import { gardenAddress } from "../env";
import { counted, formatEth } from "../format";
import { gardenAbi } from "../garden/abi";
import { writeProblem } from "../garden/errors";
import { gardenKeys, useListUpdates, type useGardenParams } from "../garden/reads";
import { sendToGarden, type WriteStep } from "../garden/write";
import { Crystal } from "./Crystal";
import "./Forge.css";

type ForgeState = { step: "idle" } | { step: WriteStep } | { step: "failed"; error: Error };

/**
 * La Forgia (RULES.md §4): a crystal for the charge, the same for everyone. The charge and the flow of MANA are read
 * from Garden, never written in the copy (DESIGN.md §8).
 *
 * The new crystal is sealed, as every crystal is until its owner decrypts it: its element is drawn in secret, and the
 * page learns it only when the player asks.
 */
export function Forge({
  params,
  owner,
  onForged,
}: {
  params: ReturnType<typeof useGardenParams>;
  owner: Address;
  onForged: (tokenId: bigint) => void;
}) {
  const config = useConfig();
  const queryClient = useQueryClient();
  const [state, setState] = useState<ForgeState>({ step: "idle" });
  const list = useListUpdates();
  const busy = state.step === "checking" || state.step === "confirming" || state.step === "mining";
  const charge = params.data?.charge;

  // One forge at a time. The disabled button stops a second click once React has drawn it, which can come after a
  // second click in the same task: this guard does not wait for that.
  const inFlight = useRef(false);

  async function forge() {
    if (charge === undefined || gardenAddress === undefined || inFlight.current) return;
    inFlight.current = true;
    try {
      const receipt = await sendToGarden(
        config,
        gardenAddress,
        owner,
        { functionName: "forge", value: charge },
        (step) => setState({ step }),
      );
      const [forged] = parseEventLogs({ abi: gardenAbi, eventName: "Forged", logs: receipt.logs });
      setState({ step: "idle" });
      // The receipt is the authority: the new crystal joins the list now, whatever the endpoint answers next. Without
      // its event, which a successful forge always emits, the list is read again.
      if (forged) {
        await list.forged(owner, forged.args.tokenId, receipt.blockNumber);
        onForged(forged.args.tokenId);
      } else {
        await queryClient.invalidateQueries({ queryKey: gardenKeys.crystals(owner) });
      }
    } catch (error) {
      setState({ step: "failed", error: error instanceof Error ? error : new Error(String(error)) });
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <section className="card forge" aria-labelledby="forgia">
      <div className="forge__stage crystal-stage crystal-stage--sealed">
        <Crystal kind="sealed" size={96} />
      </div>
      <div className="forge__text">
        <p className="eyebrow">La Forgia</p>
        <h2 id="forgia">Forgia un cristallo</h2>
        {params.data ? (
          <p>
            La carica, {formatEth(params.data.charge)}, è uguale per tutti: resta nel Monolito finché il cristallo vive,
            e torna a te quando lo frantumi. Il cristallo nasce al livello 1, senza MANA, con un elemento estratto a
            sorte in segreto; poi riceve {counted(params.data.manaPerDay, "MANA", "MANA")} al giorno.
          </p>
        ) : params.isError ? (
          <p role="alert">Lettura della carica non riuscita: ricarica la pagina.</p>
        ) : (
          <p className="pending">Lettura della carica…</p>
        )}
        <div className="actions" aria-live="polite">
          <button type="button" onClick={() => void forge()} disabled={charge === undefined || busy}>
            {state.step === "checking"
              ? "Verifica…"
              : state.step === "confirming"
                ? "Conferma nel wallet…"
                : state.step === "mining"
                  ? "Forgiatura: attesa del blocco…"
                  : charge === undefined
                    ? "Forgia un cristallo"
                    : `Forgia per ${formatEth(charge)}`}
          </button>
          {state.step === "failed" && <p role="alert">{writeProblem("Forgiatura non riuscita", state.error)}</p>}
        </div>
      </div>
    </section>
  );
}
