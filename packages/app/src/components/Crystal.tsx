import type { Element } from "../elements";
import "./Crystal.css";

/** A crystal of a known element, or one whose secrets the viewer cannot read. */
export type CrystalKind = Element | "sealed";

type Tone = "glint" | "light" | "base" | "deep";

/**
 * Each element is the solid Plato gave it in the Timaeus, the dialogue that also tells of Atlantis: Fire the
 * tetrahedron, Earth the cube, Water the icosahedron. A crystal the viewer cannot read is the dodecahedron, the solid
 * the Pythagoreans are said to have kept secret, in frosted glass: so the shape of a sealed crystal says nothing of its
 * element, and the true one appears only to whoever decrypts it.
 *
 * Orthographic views in a 100×100 box, with the back faces dropped, each face toned by its angle to a light above,
 * left and in front of it: `glint` faces it, `deep` turns away. The faces come lit first.
 */
const SOLIDS: Record<CrystalKind, readonly (readonly [Tone, string])[]> = {
  fire: [
    ["glint", "4,89.7 50,56.3 50,10.3"],
    ["base", "50,10.3 50,56.3 96,89.7"],
    ["deep", "96,89.7 50,56.3 4,89.7"],
  ],
  earth: [
    ["glint", "93.9,16.7 39.9,4 6.1,24.2 60.1,36.9"],
    ["light", "6.1,24.2 6.1,83.3 60.1,96 60.1,36.9"],
    ["deep", "60.1,96 93.9,75.8 93.9,16.7 60.1,36.9"],
  ],
  water: [
    ["glint", "64.9,30.8 27.3,12 22.4,55.2"],
    ["glint", "27.3,12 4,48.9 22.4,55.2"],
    ["light", "72.7,9.4 27.3,12 64.9,30.8"],
    ["light", "22.4,55.2 64.9,79.4 64.9,30.8"],
    ["light", "4,48.9 27.3,90.6 22.4,55.2"],
    ["base", "72.7,9.4 64.9,30.8 96,51.1"],
    ["base", "22.4,55.2 27.3,90.6 64.9,79.4"],
    ["base", "64.9,30.8 64.9,79.4 96,51.1"],
    ["deep", "64.9,79.4 27.3,90.6 72.7,88"],
    ["deep", "96,51.1 64.9,79.4 72.7,88"],
  ],
  sealed: [
    ["glint", "65.4,10.9 34.6,7.4 16,29.6 35.3,46.9 65.9,35.3"],
    ["light", "16,29.6 4,50.2 16,80.2 35.3,78.1 35.3,46.9"],
    ["base", "35.3,46.9 35.3,78.1 65.9,85.8 84.8,59.3 65.9,35.3"],
    ["base", "84.8,59.3 96,49.8 84,19.8 65.4,10.9 65.9,35.3"],
    ["deep", "65.9,85.8 35.3,78.1 16,80.2 34.6,89.1 65.4,92.6"],
    ["deep", "65.9,85.8 65.4,92.6 84,70.4 96,49.8 84.8,59.3"],
  ],
};

/**
 * A crystal, drawn in the banner's line. The picture is decoration unless it is given a `label`: next to the
 * element's name it adds nothing for a screen reader, alone it must say what it shows.
 */
export function Crystal({ kind, size = 96, label }: { kind: CrystalKind; size?: number; label?: string }) {
  return (
    <svg
      className={`crystal crystal--${kind}`}
      viewBox="0 0 100 100"
      width={size}
      height={size}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {SOLIDS[kind].map(([tone, points]) => (
        <polygon key={points} className={`crystal__face crystal__face--${tone}`} points={points} />
      ))}
    </svg>
  );
}
