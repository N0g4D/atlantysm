/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Garden's address on Sepolia, from the environment: it is never written in the code (SEASON0.md §4). */
  readonly VITE_GARDEN_ADDRESS?: string;
  /** A Sepolia endpoint for the app's reads. Unset, the app uses the public one of Zama's Sepolia preset. */
  readonly VITE_SEPOLIA_RPC_URL?: string;
  /**
   * A local anvil with Zama's cleartext stack, for `vite --mode anvil` only (src/chain.ts). `pnpm --filter garden anvil`
   * writes all four to `.env.anvil.local`.
   */
  readonly VITE_LOCAL_RPC_URL?: string;
  readonly VITE_LOCAL_GATEWAY_CHAIN_ID?: string;
  readonly VITE_LOCAL_DECRYPTION_ADDRESS?: string;
  readonly VITE_LOCAL_INPUT_VERIFICATION_ADDRESS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
