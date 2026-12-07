import { injected, useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { sepolia } from "../chain";
import { describeError, isRejection, shortAddress } from "../format";

/**
 * The wallet, in the three states of the `react-wagmi` example: not connected, connected to another chain, connected
 * to Sepolia. wagmi keeps the connection and restores it when the page loads again.
 *
 * Only a connection the wallet has confirmed counts, so the page offers the button while wagmi restores a saved one.
 * During the restore wagmi 2 already reports the saved address as connected (`isConnected` is `!!address` while
 * reconnecting), and it waits on the wallet's `eth_accounts` with no timeout. A wallet that never answers would leave
 * the page showing an account nobody confirmed, and a disconnect button for a connector that is not there.
 */
export function Wallet() {
  const { address, chainId, status } = useAccount();
  const { connect, isPending: connecting, error: connectError } = useConnect();
  const { switchChain, isPending: switching, error: switchError } = useSwitchChain();

  if (status !== "connected" || address === undefined) {
    return (
      <section className="panel">
        <button type="button" onClick={() => connect({ connector: injected() })} disabled={connecting}>
          {connecting ? "Collegamento…" : "Collega il wallet"}
        </button>
        {connectError && <p role="alert">{connectProblem(connectError)}</p>}
      </section>
    );
  }

  if (chainId !== sepolia.id) {
    return (
      <section className="panel">
        <p>
          Il wallet è su un'altra rete (chain ID {chainId}). Atlantysm Season 0 si gioca su {sepolia.name}.
        </p>
        <button type="button" onClick={() => switchChain({ chainId: sepolia.id })} disabled={switching}>
          {switching ? "Cambio di rete…" : `Passa a ${sepolia.name}`}
        </button>
        {switchError && <p role="alert">{switchProblem(switchError)}</p>}
        <Disconnect />
      </section>
    );
  }

  return (
    <section className="panel">
      <p>
        Collegato a {sepolia.name}: <code title={address}>{shortAddress(address)}</code>
      </p>
      <Disconnect />
    </section>
  );
}

function Disconnect() {
  const { disconnect, error } = useDisconnect();
  return (
    <>
      <button type="button" className="secondary" onClick={() => disconnect()}>
        Scollega
      </button>
      {error && <p role="alert">Scollegamento non riuscito: {describeError(error)}</p>}
    </>
  );
}

function connectProblem(error: Error): string {
  // The injected connector throws ProviderNotFoundError when the browser has no wallet at all.
  if (error.name === "ProviderNotFoundError") {
    return "Nessun wallet nel browser: installane uno, come MetaMask o Rabby, e ricarica la pagina.";
  }
  if (isRejection(error)) return "Collegamento rifiutato nel wallet.";
  return `Collegamento non riuscito: ${describeError(error)}`;
}

function switchProblem(error: Error): string {
  if (isRejection(error)) return "Cambio di rete rifiutato nel wallet.";
  return `Il wallet non è passato a ${sepolia.name} (${describeError(error)}). Puoi cambiare rete dal wallet.`;
}
