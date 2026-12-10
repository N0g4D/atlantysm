/**
 * The three elements (RULES.md §4, §7), as the app names and draws them.
 *
 * The order is Garden's: a crystal's encrypted element decrypts to 0 for Fire, 1 for Earth and 2 for Water
 * (`Garden.sol`, `Crystal.element`), and each element beats the next one round the triangle.
 */
export const ELEMENTS = ["fire", "earth", "water"] as const;

export type Element = (typeof ELEMENTS)[number];

/** The element this one beats: Fire beats Earth, Earth beats Water, Water beats Fire. */
export function beats(element: Element): Element {
  return ELEMENTS[(ELEMENTS.indexOf(element) + 1) % ELEMENTS.length]!;
}

/** The element that beats this one. */
export function beatenBy(element: Element): Element {
  return ELEMENTS[(ELEMENTS.indexOf(element) + ELEMENTS.length - 1) % ELEMENTS.length]!;
}

/**
 * Italian names. `the` is the name with its article, for sentences such as "batte la Terra" or "perde con l'Acqua".
 * Italian elides the article before a vowel, so the forms are written out rather than built.
 */
export const ELEMENT_NAMES: Record<Element, { name: string; the: string }> = {
  fire: { name: "Fuoco", the: "il Fuoco" },
  earth: { name: "Terra", the: "la Terra" },
  water: { name: "Acqua", the: "l'Acqua" },
};
