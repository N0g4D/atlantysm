import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ZamaProvider } from "@zama-fhe/react-sdk";
import { createConfig as createZamaConfig } from "@zama-fhe/react-sdk/wagmi";
import { web } from "@zama-fhe/sdk/web";
import type { ReactNode } from "react";
import { WagmiProvider } from "wagmi";
import { fheChain } from "./chain";
import { wagmiConfig } from "./wallet";

// Module-level, as in the `react-wagmi` example: a config made again on a render would reset wagmi and the SDK.
const queryClient = new QueryClient();

/**
 * Zama's SDK, driven by wagmi's connection: it follows the account and the chain on its own.
 * - The browser talks to Zama's Sepolia relayer directly. The example sends it through a server of its own, to keep
 *   mainnet API keys off the page; Sepolia's relayer needs no key and answers pages from any origin (SEASON0.md §3).
 * - Permits and the transport key pair are kept in IndexedDB, the SDK's default in a browser, and wiped when the
 *   account changes or disconnects (`clearCredentialsOnWalletChange`, on by default).
 */
const zamaConfig = createZamaConfig({
  wagmiConfig,
  chains: [fheChain],
  relayers: { [fheChain.id]: web() },
});

export function Providers({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <ZamaProvider config={zamaConfig}>{children}</ZamaProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
