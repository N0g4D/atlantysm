import { useRef, type ReactNode, type RefObject } from "react";
import type { Address } from "viem";
import { useAccount } from "wagmi";
import { appChain } from "../chain";
import { CrystalCard } from "../components/CrystalCard";
import { Forge } from "../components/Forge";
import { Notices, useNotices } from "../components/Notices";
import { connectProblem, useConnectWallet } from "../components/Wallet";
import { gardenAddress, gardenProblem } from "../env";
import { counted, describeError, formatCount, fragment } from "../format";
import { useGardenParams, useMyCrystals, type GardenParams } from "../garden/reads";
import { PERMIT_DAYS } from "../secrets";
import "./Crystals.css";

/**
 * The player's crystals: La Forgia (T12) and the Santuario (T13) on one page. A crystal is forged here, listed with
 * its public record, read on a click, attuned and shattered.
 *
 * Its secrets are decrypted only when the player asks, after the wallet signs a permit, never when the page loads, and
 * everything decrypted is forgotten when the account or the chain changes (SEASON0.md §4, `secrets.tsx`).
 */
export function Crystals() {
  const { address, chainId, status } = useAccount();
  const params = useGardenParams();
  const ready = status === "connected" && address !== undefined && chainId === appChain.id;

  return (
    <>
      <section className="page page-intro" aria-labelledby="cristalli">
        <p className="eyebrow">La Forgia e il Santuario</p>
        <h1 id="cristalli" tabIndex={-1}>
          I tuoi cristalli
        </h1>
        <p className="lead">
          Qui forgi i tuoi cristalli, ne leggi i segreti e li fai salire di livello. Elemento, livello e MANA sono
          cifrati sulla catena: il livello e il MANA li legge solo chi possiede il cristallo, l'elemento anche chi lo ha
          posseduto prima.
        </p>
      </section>

      {gardenAddress === undefined ? (
        <div className="page">
          <p role="alert">{gardenProblem}</p>
        </div>
      ) : !ready ? (
        <Connect connected={status === "connected"} />
      ) : (
        // Keyed by the account and the chain: when either changes, React drops the cards and every state they hold
        // before anything renders. A card's state can hold what its owner decrypted, such as what an attunement did.
        <Garden key={`${chainId}:${address}`} owner={address} params={params} />
      )}
    </>
  );
}

/** Without a wallet on the right chain there are no crystals to show: say what to do. */
function Connect({ connected }: { connected: boolean }) {
  const { connect, connecting, error } = useConnectWallet();
  return (
    <div className="page">
      <div className="card connect-card">
        {connected ? (
          <p>
            Il wallet è su un'altra rete. I tuoi cristalli sono su {appChain.name}: cambia rete dall'intestazione della
            pagina.
          </p>
        ) : (
          <>
            <p>Collega il wallet per forgiare un cristallo e vedere i tuoi.</p>
            <button type="button" onClick={connect} disabled={connecting}>
              {connecting ? "Collegamento…" : "Collega il wallet"}
            </button>
            {error && <p role="alert">{connectProblem(error)}</p>}
          </>
        )}
      </div>
    </div>
  );
}

/** The forge and the crystals of one account on one chain. */
function Garden({ owner, params }: { owner: Address; params: ReturnType<typeof useGardenParams> }) {
  const notices = useNotices();
  const listHeading = useRef<HTMLHeadingElement>(null);
  return (
    <div className="page crystals-layout">
      <Forge
        params={params}
        owner={owner}
        onForged={(tokenId) =>
          notices.add(
            `forged-${tokenId}`,
            `Il cristallo n. ${formatCount(tokenId)} è nato. Decifralo per scoprire il suo elemento.`,
          )
        }
      />
      <MyCrystals
        owner={owner}
        params={params.data}
        onRetryParams={params.isError ? () => void params.refetch() : undefined}
        heading={listHeading}
        notices={<Notices notices={notices.list} onDismiss={notices.dismiss} />}
        onShattered={(tokenId, text) => {
          notices.add(`shattered-${tokenId}`, text);
          // The card that had the focus is gone: the focus goes to the list's title, with the notice just below it.
          listHeading.current?.focus();
          listHeading.current?.scrollIntoView({ block: "nearest" });
        }}
      />
    </div>
  );
}

function MyCrystals({
  owner,
  params,
  heading,
  notices,
  onRetryParams,
  onShattered,
}: {
  owner: Address;
  params: GardenParams | undefined;
  onRetryParams: (() => void) | undefined;
  heading: RefObject<HTMLHeadingElement>;
  notices: ReactNode;
  onShattered: (tokenId: bigint, text: string) => void;
}) {
  const crystals = useMyCrystals(owner);

  return (
    <section className="my-crystals" aria-labelledby="elenco">
      <header className="my-crystals__header">
        <h2 id="elenco" ref={heading} tabIndex={-1}>
          I cristalli che possiedi
        </h2>
        {crystals.data && <p className="muted">{counted(crystals.data.length, "cristallo", "cristalli")}</p>}
      </header>
      <p className="my-crystals__about muted">
        Per leggere i segreti di un cristallo il wallet firma un permesso di decifratura: una firma, non una
        transazione, che non costa nulla e vale per tutti i tuoi cristalli per{" "}
        {counted(PERMIT_DAYS, "giorno", "giorni")}. I valori decifrati restano solo su questa pagina, finché non la
        ricarichi o cambi account o rete.
      </p>
      {notices}

      {crystals.isPending ? (
        <p className="pending" aria-live="polite">
          Lettura dei tuoi cristalli…
        </p>
      ) : crystals.isLoadingError ? (
        <div className="actions">
          <p role="alert">Lettura dei tuoi cristalli non riuscita: {fragment(describeError(crystals.error))}.</p>
          <button type="button" className="secondary" onClick={() => void crystals.refetch()}>
            Riprova
          </button>
        </div>
      ) : (
        <>
          {/* A later read that fails keeps the list as it was, and says so. */}
          {crystals.isError && (
            <div className="actions">
              <p role="alert">L'elenco non si è potuto leggere di nuovo: {fragment(describeError(crystals.error))}.</p>
              <button type="button" className="secondary" onClick={() => void crystals.refetch()}>
                Riprova
              </button>
            </div>
          )}
          {crystals.data.length === 0 ? (
            <p className="card empty-card">Non hai ancora cristalli: forgiane uno.</p>
          ) : (
            <ul className="crystal-list" role="list">
              {crystals.data.map((tokenId) => (
                <li key={tokenId.toString()}>
                  <CrystalCard
                    tokenId={tokenId}
                    owner={owner}
                    params={params}
                    onRetryParams={onRetryParams}
                    onShattered={onShattered}
                  />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
