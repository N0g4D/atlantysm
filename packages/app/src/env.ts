import { getAddress, isAddress, type Address } from "viem";

// What the app takes from the environment, which Vite fixes at build time. Garden is immutable, and a fix is a new
// deployment (SEASON0.md §2), so its address lives in the environment and never in the code: pointing the app at
// another Garden changes a setting, not a line.

const rawGarden = import.meta.env.VITE_GARDEN_ADDRESS?.trim() ?? "";

/** Garden's address, checksummed. Undefined when the environment gives none, or something that is not an address. */
export const gardenAddress: Address | undefined = isAddress(rawGarden) ? getAddress(rawGarden) : undefined;

/** Why there is no Garden to read, said on the page. Undefined when there is one. */
export const gardenProblem: string | undefined =
  gardenAddress !== undefined
    ? undefined
    : rawGarden === ""
      ? "Manca l'indirizzo del Garden: l'app lo legge da VITE_GARDEN_ADDRESS (vedi packages/app/.env.example)."
      : `VITE_GARDEN_ADDRESS non è un indirizzo valido: ${rawGarden}`;

/** The Sepolia endpoint the app reads from, when one is set. Unset, the app uses the public one of Zama's preset. */
export const sepoliaRpcUrl: string | undefined = import.meta.env.VITE_SEPOLIA_RPC_URL?.trim() || undefined;
