import { ELEMENTS, ELEMENT_NAMES } from "../elements";
import { formatCount } from "../format";
import type { CrystalState } from "../garden/reads";
import type { Secrets } from "../secrets";

/**
 * One of the player's crystals, in a line for a list to choose from: its number, then what the player has decrypted of
 * it for its current handles, or *velato*. A choice in the Arena is a move, so the player sees the element it brings.
 */
export function crystalLabel(crystal: CrystalState, secrets: Secrets): string {
  const element = secrets.value(crystal.handles.element);
  const level = secrets.value(crystal.handles.level);
  const mana = secrets.value(crystal.handles.mana);
  const name = element !== undefined ? ELEMENTS[Number(element)] : undefined;
  const parts = [`Cristallo n. ${formatCount(crystal.tokenId)}`, name ? ELEMENT_NAMES[name].name : "velato"];
  if (level !== undefined) parts.push(`livello ${formatCount(level)}`);
  if (mana !== undefined) parts.push(`${formatCount(mana + crystal.pendingMana)} MANA`);
  return parts.join(" · ");
}
