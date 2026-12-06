import { injected, useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { sepolia } from "../chain";
import { describeError, isRejection, shortAddress } from "../format";

/**
 * The wallet, in the three states of the `react-wagmi` example: not connected, connected to another chain, connected
 * to Sepolia. wagmi keeps the connection and restores it when the page loads again.
 *
 * The button stays until the wallet is connected, even while wagmi restores a connection on load. wagmi 2 waits on
 * the wallet's `eth_accounts` without a timeout, and MetaMask can leave the first request of a page unanswered while
 * its background wakes up: a page that waited for the restore would then show no button at all.
 */
export function Wallet() {
  const { address, chainId, isConnected } = useAccount();
  const { connect, isPending: connecting, error: connectError } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: switching, error: switchError } = useSwitchChain();

  if (!isConnected || address === undefined) {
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
        <DisconnectButton onDisconnect={() => disconnect()} />
      </section>
    );
  }

  return (
    <section className="panel">
      <p>
        Collegato su {sepolia.name}: <code title={address}>{shortAddress(address)}</code>
      </p>
      <DisconnectButton onDisconnect={() => disconnect()} />
    </section>
  );
}

function DisconnectButton({ onDisconnect }: { onDisconnect: () => void }) {
  return (
    <button type="button" className="secondary" onClick={onDisconnect}>
      Scollega
    </button>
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
