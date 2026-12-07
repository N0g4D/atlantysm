import { useReadContract } from "wagmi";
import { sepolia } from "../chain";
import { gardenAddress, gardenProblem } from "../env";
import { describeError, shortAddress } from "../format";
import { gardenAbi } from "../garden/abi";

/**
 * The season in progress, read from Garden through the app's own Sepolia endpoint. It is public, so it needs no
 * wallet: a visitor who has none still sees it.
 */
export function Season() {
  const season = useReadContract({
    address: gardenAddress,
    abi: gardenAbi,
    functionName: "currentSeason",
    chainId: sepolia.id,
    query: { enabled: gardenAddress !== undefined },
  });

  if (gardenAddress === undefined) {
    return (
      <section className="panel">
        <p role="alert">{gardenProblem}</p>
      </section>
    );
  }

  return (
    <section className="panel">
      {season.isPending ? (
        <p aria-live="polite">Lettura del Garden…</p>
      ) : season.isError ? (
        <>
          <p role="alert">Lettura del Garden non riuscita: {describeError(season.error)}</p>
          <button type="button" onClick={() => void season.refetch()}>
            Riprova
          </button>
        </>
      ) : (
        // Season 0 is the testnet period, and its seasons last a few days each (RULES.md §11): say which is which.
        <p className="season">
          Stagione <strong>{season.data.toString()}</strong> di Season 0, in corso
        </p>
      )}
      <p className="garden">
        Garden{" "}
        <a
          href={`${sepolia.blockExplorers.default.url}/address/${gardenAddress}`}
          target="_blank"
          rel="noreferrer"
          title={gardenAddress}
        >
          {shortAddress(gardenAddress)}
        </a>{" "}
        su {sepolia.name}
      </p>
    </section>
  );
}
