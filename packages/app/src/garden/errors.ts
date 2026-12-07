import { BaseError, InsufficientFundsError } from "viem";
import { describeError, fragment, isRejection, revertName } from "../format";

/**
 * What Garden's refusals mean for a player, in Italian. Every one of them reads public data only (SEASON0.md §2.3,
 * rule 2), so saying why a call failed reveals nothing. The errors a page cannot meet, such as those of the Arena, fall
 * back to their name.
 */
const REFUSALS: Record<string, string> = {
  WrongCharge: "La carica pagata non è quella del Garden.",
  NotOwner: "Questo cristallo non è tuo.",
  ERC721NonexistentToken: "Questo cristallo non esiste più: forse è stato frantumato.",
  CrystalWaiting:
    "Il cristallo aspetta in una sfida dell'Arena: finché la sfida è aperta non si può frantumare né cedere.",
  ChargeNotReturned: "Il Garden non è riuscito a restituire la carica, e il cristallo è rimasto intatto.",
  MissingProof: "La scelta è arrivata senza la prova della cifratura.",
  ChoiceReused: "Questa scelta cifrata era già stata usata: ogni salita o pausa ne vuole una nuova.",
  ReentrancyGuardReentrantCall: "Il Garden ha rifiutato una chiamata annidata.",
};

/**
 * A failed write, in a sentence for the page: the wallet's refusal, Garden's reason, or what viem says. `what` names
 * the action, as in "Forgiatura non riuscita".
 */
export function writeProblem(what: string, error: Error): string {
  if (isRejection(error)) return `${what}: richiesta rifiutata nel wallet.`;
  const name = revertName(error);
  if (name) return `${what}: ${fragment(REFUSALS[name] ?? `il Garden ha rifiutato la chiamata (${name})`)}.`;
  // The first failure of a new player: a wallet without the Sepolia ETH for the charge and the gas.
  if (error instanceof BaseError && error.walk((cause) => cause instanceof InsufficientFundsError)) {
    return `${what}: il wallet non ha abbastanza ETH per la carica e il gas.`;
  }
  return `${what}: ${fragment(describeError(error))}.`;
}
