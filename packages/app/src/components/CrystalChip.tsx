import type { Hex } from "viem";
import { ELEMENTS } from "../elements";
import { formatCount } from "../format";
import { useSecrets } from "../secrets";
import { Crystal } from "./Crystal";
import { ElementTag } from "./ElementTag";
import "./CrystalChip.css";

/**
 * A crystal named in the Arena: its solid on a small stage, its number, and its element when this account has
 * decrypted it in this session (`secrets.tsx`), which it can only for a crystal it owns or has owned. Any other crystal
 * is sealed: the dodecahedron and *Velato* (DESIGN.md §5). `note` says whose it is, or what it did in a duel.
 */
export function CrystalChip({ tokenId, element, note }: { tokenId: bigint; element?: Hex; note?: string }) {
  const secrets = useSecrets();
  const value = element !== undefined ? secrets.value(element) : undefined;
  const kind = (value !== undefined ? ELEMENTS[Number(value)] : undefined) ?? "sealed";
  return (
    <div className="crystal-chip">
      <div className={`crystal-chip__stage crystal-stage crystal-stage--${kind}`}>
        <Crystal kind={kind} size={40} />
      </div>
      <div className="crystal-chip__name">
        <p>
          Cristallo <span className="figure">n. {formatCount(tokenId)}</span>
        </p>
        {/* A line of its own: beside the number it wrapped in the middle on a narrow card. */}
        {note && <p className="crystal-chip__note">{note}</p>}
        {kind === "sealed" ? <span className="sealed-tag">Velato</span> : <ElementTag element={kind} />}
      </div>
    </div>
  );
}
