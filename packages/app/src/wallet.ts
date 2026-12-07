import { createConfig, http, injected } from "wagmi";
import { sepolia } from "./chain";

/**
 * wagmi's config, made once: making it again on a render would reset the connection. The wallet is the browser's own,
 * through the injected connector, as in the `react-wagmi` example when it runs without Dynamic.
 *
 * Unlike the example, wagmi does not look for the other wallets that announce themselves (EIP-6963). It would make a
 * connector for each, and when the page loads it waits on every one's `eth_accounts`, with no timeout. On a browser
 * where one extension announces a provider that never answers, the restore of a connection never ends. The app only
 * uses `window.ethereum`.
 *
 * Transactions will carry no gas limit. The wallet asks its node to estimate it, and Sepolia's nodes price gas by the
 * Glamsterdam rules it has run since October 2026: a forge takes 1.77 million gas there and a join 2.17 million, far
 * from what a client pricing by the rules before it would give (SEASON0.md §6).
 */
export const wagmiConfig = createConfig({
  chains: [sepolia],
  transports: { [sepolia.id]: http(sepolia.rpcUrls.default.http[0]) },
  connectors: [injected()],
  multiInjectedProviderDiscovery: false,
});
