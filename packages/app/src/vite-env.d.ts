/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Garden's address on Sepolia, from the environment: it is never written in the code (SEASON0.md §4). */
  readonly VITE_GARDEN_ADDRESS?: string;
  /** A Sepolia endpoint for the app's reads. Unset, the app uses the public one of Zama's Sepolia preset. */
  readonly VITE_SEPOLIA_RPC_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
