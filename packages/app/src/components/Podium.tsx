import { counted } from "../format";
import type { CrystalState, SeasonRanking } from "../garden/reads";
import { CrystalChip } from "./CrystalChip";
import "./Podium.css";

/** The three places, numbered like the bays of the home view's colonnade, and named for a screen reader. */
const PLACES = [
  { numeral: "I", name: "Primo posto" },
  { numeral: "II", name: "Secondo posto" },
  { numeral: "III", name: "Terzo posto" },
] as const;

/** The place a crystal holds in a season's top three, as a sentence ends: "primo in classifica". Undefined outside it. */
export function standing(top: SeasonRanking["top"], tokenId: bigint): string | undefined {
  const names = ["primo", "secondo", "terzo"] as const;
  const name = names[top.findIndex((place) => place.crystal === tokenId)];
  return name && `${name} in classifica`;
}

/**
 * A season's top three (RULES.md §8), best first: each crystal with the wins that count for the season, which are
 * public. A crystal shows its element only to an account that has decrypted it in this session, so every other
 * player's is sealed, as in the Arena (DESIGN.md §5). A place nobody took says so.
 *
 * `none` is said in the podium's place when no result counts for the season.
 */
export function Podium({
  top,
  owned,
  mine,
  none,
}: {
  top: SeasonRanking["top"];
  /** The ids of the viewer's crystals, by the list of them: theirs are marked *tuo*. */
  owned: ReadonlySet<bigint>;
  /** The viewer's crystals as read, by id: their element shows when the viewer has decrypted it. */
  mine: ReadonlyMap<bigint, CrystalState>;
  none: string;
}) {
  if (top.length === 0) return <p className="muted">{none}</p>;
  return (
    <ol className="podium" role="list">
      {PLACES.map(({ numeral, name }, index) => {
        const place = top[index];
        return (
          <li key={numeral} className="podium__place">
            <span className="podium__numeral" aria-hidden="true">
              {numeral}
            </span>
            <span className="visually-hidden">{name}: </span>
            {place ? (
              <CrystalChip
                tokenId={place.crystal}
                element={mine.get(place.crystal)?.handles.element}
                note={`${owned.has(place.crystal) ? "tuo · " : ""}${counted(place.wins, "vittoria", "vittorie")}`}
              />
            ) : (
              <p className="podium__empty muted">nessun cristallo</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
