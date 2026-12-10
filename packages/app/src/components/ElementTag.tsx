import { ELEMENT_NAMES, type Element } from "../elements";
import "./ElementTag.css";

/**
 * The alchemists' signs: Fire a triangle pointing up, Water one pointing down, Earth one pointing down and crossed.
 * With the element's name beside it, the sign tells the three apart without their colours.
 */
const SIGNS: Record<Element, string> = {
  fire: "M12 3.5 21 19.5H3Z",
  water: "M3 4.5H21L12 20.5Z",
  earth: "M3 4.5H21L12 20.5ZM4.5 11H19.5",
};

export function ElementSign({ element }: { element: Element }) {
  return (
    <svg className="element-sign" viewBox="0 0 24 24" aria-hidden="true">
      <path d={SIGNS[element]} />
    </svg>
  );
}

/** An element's name with its sign, in its colour: the way the app writes an element anywhere. */
export function ElementTag({ element }: { element: Element }) {
  return (
    <span className={`element-tag element-tag--${element}`}>
      <ElementSign element={element} />
      {ELEMENT_NAMES[element].name}
    </span>
  );
}
