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
 *
 * It lives in the header. The controls sit at the end of the header's row, and what the wallet has to say (another
 * chain, an error) takes a row of its own below it, so that a long sentence never squeezes the wordmark.
 */
export function Wallet() {
  const { address, chainId, status } = useAccount();
  const { connect, isPending: connecting, error: connectError } = useConnect();
  const { switchChain, isPending: switching, error: switchError } = useSwitchChain();
  const { disconnect, error: disconnectError } = useDisconnect();

  if (status !== "connected" || address === undefined) {
    return (
      <>
        <div className="wallet">
          <button type="button" onClick={() => connect({ connector: injected() })} disabled={connecting}>
            {connecting ? "Collegamento…" : "Collega il wallet"}
          </button>
        </div>
        {connectError && (
          <div className="wallet-notice">
            <p role="alert">{connectProblem(connectError)}</p>
          </div>
        )}
      </>
    );
  }

  const disconnectButton = (
    <button type="button" className="secondary" onClick={() => disconnect()}>
      Scollega
    </button>
  );
  const disconnectProblem = disconnectError && (
    <p role="alert">Scollegamento non riuscito: {describeError(disconnectError)}</p>
  );

  if (chainId !== sepolia.id) {
    return (
      <>
        <div className="wallet">
          <button type="button" onClick={() => switchChain({ chainId: sepolia.id })} disabled={switching}>
            {switching ? "Cambio di rete…" : `Passa a ${sepolia.name}`}
          </button>
          {disconnectButton}
        </div>
        <div className="wallet-notice">
          <p>
            Il wallet è su un'altra rete (chain ID {chainId}). Atlantysm Season 0 si gioca su {sepolia.name}.
          </p>
          {switchError && <p role="alert">{switchProblem(switchError)}</p>}
          {disconnectProblem}
        </div>
      </>
    );
  }

  return (
    <>
      <div className="wallet">
        <p className="wallet__account" title={address}>
          <span className="visually-hidden">Collegato a {sepolia.name}: </span>
          <code>{shortAddress(address)}</code>
        </p>
        {disconnectButton}
      </div>
      {disconnectProblem && <div className="wallet-notice">{disconnectProblem}</div>}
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
