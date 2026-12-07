import "./Monolith.css";

/**
 * The Monolith, as the banner shows it: a crystal of Ethereum floating over a round plinth, under the garden's arch.
 *
 * It is an octahedron, the solid the Timaeus gives to air, after the elements' (see Crystal). It stands stretched
 * upright and turned a little, so that it reads as a crystal rather than a logo, and its four faces keep the banner's
 * colours. The dotted orbit and its three spheres are the charges the crystals leave in it (RULES.md §1). Flat fills
 * and one line, like the banner: no gradients, no motion.
 */
export function Monolith({ label }: { label?: string }) {
  return (
    <svg
      className="monolith"
      viewBox="0 0 400 466"
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <g className="monolith__arch">
        {/* Closed along the floor, which the plinth stands on. */}
        <path className="monolith__arch-frame" d="M52 465V196A148 148 0 0 1 348 196V465Z" />
        <path className="monolith__arch-opening" d="M74 465V196A126 126 0 0 1 326 196V465Z" />
      </g>

      <circle className="monolith__orbit" cx="200" cy="204" r="118" />
      <circle className="monolith__charge monolith__charge--lavender" cx="93" cy="154" r="12" />
      <circle className="monolith__charge monolith__charge--mint" cx="132" cy="107" r="7" />
      <circle className="monolith__charge monolith__charge--sky" cx="311" cy="244" r="9" />

      <g className="monolith__plinth">
        <path d="M100 412V442A100 18 0 0 0 300 442V412" />
        <ellipse cx="200" cy="412" rx="100" ry="18" />
        <path
          className="monolith__plinth-band"
          d="M284.9 442.5 288.2 433.5 291.5 442.5ZM260.7 447.5 265.9 438.5 271.2 447.5ZM228.7 450.8 235.2 441.8 241.8 450.8ZM193 452 200 443 207 452ZM158.2 450.8 164.8 441.8 171.3 450.8ZM128.8 447.5 134.1 438.5 139.3 447.5ZM108.5 442.5 111.8 433.5 115.1 442.5Z"
        />
        <ellipse className="monolith__shadow" cx="200" cy="411" rx="46" ry="7" />
      </g>

      {/* The octahedron, drawn in a 100×100 box (see Crystal) and set over the plinth at three times that size. */}
      <g transform="translate(50 54) scale(3)">
        <Faces />
      </g>
    </svg>
  );
}

/** The Monolith's crystal alone, cropped to its width: the sign beside the wordmark. */
export function MonolithSign() {
  return (
    <svg className="monolith-sign" viewBox="22 0 56 100" aria-hidden="true">
      <Faces />
    </svg>
  );
}

/** The octahedron's four visible faces in a 100×100 box, lit from above on the left like the crystals. */
function Faces() {
  return (
    <>
      <polygon className="monolith__face monolith__face--lavender" points="50,2 25.1,51.4 56.7,55.2" />
      <polygon className="monolith__face monolith__face--mint" points="56.7,55.2 74.9,48.6 50,2" />
      <polygon className="monolith__face monolith__face--lilac" points="56.7,55.2 25.1,51.4 50,98" />
      <polygon className="monolith__face monolith__face--cornflower" points="50,98 74.9,48.6 56.7,55.2" />
    </>
  );
}
