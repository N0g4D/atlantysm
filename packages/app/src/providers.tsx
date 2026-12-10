import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ZamaProvider } from "@zama-fhe/react-sdk";
import { createConfig as createZamaConfig } from "@zama-fhe/react-sdk/wagmi";
import { cleartext, IndexedDBStorage, MemoryStorage, type GenericStorage } from "@zama-fhe/sdk";
import { web } from "@zama-fhe/sdk/web";
import type { ReactNode } from "react";
import { WagmiProvider } from "wagmi";
import { fheChain } from "./chain";
import { PERMIT_DAYS, SecretsProvider } from "./secrets";
import { wagmiConfig } from "./wallet";

// Module-level, as in the `react-wagmi` example: a config made again on a render would reset wagmi and the SDK.
const queryClient = new QueryClient();

/**
 * Zama's SDK, driven by wagmi's connection: it follows the account and the chain on its own.
 * - The browser talks to Zama's Sepolia relayer directly. The example sends it through a server of its own, to keep
 *   mainnet API keys off the page; Sepolia's relayer needs no key and answers pages from any origin (SEASON0.md §3).
 * - Permits and the transport key pair are kept in IndexedDB, the SDK's default in a browser. When the account changes
 *   or disconnects, the SDK wipes the previous account's key pair and permits (`clearCredentialsOnWalletChange`, on by
 *   default); a change of chain keeps them.
 * - A permit lasts a day (`permitTTL`), not the SDK's thirty. The transport key it goes with sits in IndexedDB
 *   unencrypted, and with a thirty-day permit anything that read it could decrypt the player's crystals for a month
 *   without the wallet asking again.
 * - Decrypted values never reach the disk (`credentialStorage`, below).
 * - In the anvil mode (src/chain.ts) the SDK talks to the local cleartext stack instead, which encrypts nothing. The
 *   mode is fixed at build time, so a production build drops that branch and the cleartext relayer with it.
 */
const zamaConfig = createZamaConfig({
  wagmiConfig,
  storage: credentialStorage(),
  permitTTL: PERMIT_DAYS,
  chains: [fheChain],
  relayers: {
    [fheChain.id]:
      import.meta.env.MODE === "anvil"
        ? cleartext()
        : web({
            // The SDK encrypts in a worker it spawns with `new Worker(new URL("./encrypt.worker.js", import.meta.url))`.
            // Under `vite dev`, pre-bundling moves that line into Vite's deps cache, where no worker file exists: the
            // request answers 504, and the SDK falls back to encrypting on the page thread, which then freezes for
            // seconds. Written here, in the app's own source, Vite rewrites the URL in development and emits the same
            // worker in the build (`worker.format` in vite.config.ts). The SDK's documented way out for Vite
            // (`offloadWorker`). Each call returns a new worker: the SDK owns its lifecycle.
            offloadWorker: () =>
              new Worker(new URL("@zama-fhe/sdk/encrypt.worker.js", import.meta.url), {
                type: "module",
                name: "zama-fhe-encrypt",
              }),
          }),
  },
});

/**
 * The SDK's storage. The SDK caches every value it decrypts in the same storage as the permits, under keys that start
 * with `zama:decrypt`, and in IndexedDB that would keep a crystal's MANA on disk across reloads. Those keys go to memory
 * instead, so a reload forgets them, as it forgets the page's own (SEASON0.md §4, `secrets.tsx`). Permits and the key
 * pair stay in the IndexedDB database the SDK uses by default, so a reload does not ask for a new signature.
 *
 * The SDK still clears the cache itself when the account or the chain changes.
 */
function credentialStorage(): GenericStorage {
  const disk = new IndexedDBStorage("CredentialStore");
  const memory = new MemoryStorage();
  const storeFor = (key: string): GenericStorage => (key.startsWith("zama:decrypt") ? memory : disk);
  return {
    get: <T,>(key: string) => storeFor(key).get<T>(key),
    set: <T,>(key: string, value: T) => storeFor(key).set<T>(key, value),
    delete: (key: string) => storeFor(key).delete(key),
  };
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <ZamaProvider config={zamaConfig}>
          <SecretsProvider>{children}</SecretsProvider>
        </ZamaProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
