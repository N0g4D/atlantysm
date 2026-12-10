import { useReadContract } from "wagmi";
import { appChain } from "../chain";
import { gardenAddress, gardenProblem } from "../env";
import { describeError } from "../format";
import { gardenAbi } from "../garden/abi";

/**
 * The season in progress, read from Garden through the app's own Sepolia endpoint. It is public, so it needs no
 * wallet: a visitor who has none still sees it.
 *
 * It is one figure of the Monolith's (`.stat`, in a `.stats` list): T15 sets the others beside it.
 */
export function Season() {
  const season = useReadContract({
    address: gardenAddress,
    abi: gardenAbi,
    functionName: "currentSeason",
    chainId: appChain.id,
    query: { enabled: gardenAddress !== undefined },
  });

  return (
    <div className="stat">
      <dt className="eyebrow">Stagione in corso</dt>
      <dd className="stat__value" aria-live="polite">
        {gardenAddress === undefined ? (
          <span role="alert">{gardenProblem}</span>
        ) : season.isPending ? (
          <span className="pending">Lettura del Garden…</span>
        ) : season.isError ? (
          <>
            <span role="alert">Lettura del Garden non riuscita: {describeError(season.error)}</span>
            <button type="button" className="secondary" onClick={() => void season.refetch()}>
              Riprova
            </button>
          </>
        ) : (
          season.data.toString()
        )}
      </dd>
      {/* Season 0 is the testnet period, and its seasons last a few days each (RULES.md §11): say which is which. */}
      <dd className="stat__note">di Season 0, su {appChain.name}</dd>
    </div>
  );
}
