import { BaseError, InsufficientFundsError } from "viem";
import { describeError, fragment, isRejection, revertName } from "../format";

/**
 * What Garden's refusals mean for a player, in Italian. Every one of them reads public data only (SEASON0.md §2.3,
 * rule 2), so saying why a call failed reveals nothing. An error no page can meet falls back to its name, and a page
 * may say one in its own words where the same error means something else there (`writeProblem`).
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
  StakeOutOfBounds: "La posta è fuori dai limiti del Garden.",
  LobbyNotOpen: "La sfida non è più aperta: qualcuno è già entrato, o è stata annullata.",
  TooEarlyToCancel: "È presto per annullare la sfida: il tempo di attesa non è ancora passato.",
  UnknownDuel: "Questo duello non esiste.",
  AlreadyPublished: "Il risultato di questo duello è già stato pubblicato.",
  UnknownSeason: "Questa stagione non esiste.",
  TooEarlyToClose: "È presto per chiudere la stagione, perché i risultati dei suoi duelli contano ancora.",
  AlreadyClosed: "La stagione è già stata chiusa.",
};

/**
 * A failed write, in a sentence for the page: the wallet's refusal, Garden's reason, or what viem says. `what` names
 * the action, as in "Forgiatura non riuscita".
 * - `refusals` says some of Garden's errors in the words of the action: `CrystalWaiting` means one thing to a shatter
 *   and another to a join.
 * - `costs` says what the ETH pays for: the charge and the gas of a forge, only the gas of anything else.
 */
export function writeProblem(
  what: string,
  error: Error,
  { refusals = {}, costs = "la carica e il gas" }: { refusals?: Record<string, string>; costs?: string } = {},
): string {
  if (isRejection(error)) return `${what}: richiesta rifiutata nel wallet.`;
  const name = revertName(error);
  if (name) {
    const reason = refusals[name] ?? REFUSALS[name] ?? `il Garden ha rifiutato la chiamata (${name})`;
    return `${what}: ${fragment(reason)}.`;
  }
  // The first failure of a new player: a wallet without the Sepolia ETH it needs.
  if (error instanceof BaseError && error.walk((cause) => cause instanceof InsufficientFundsError)) {
    return `${what}: il wallet non ha abbastanza ETH per ${costs}.`;
  }
  return `${what}: ${fragment(describeError(error))}.`;
}
