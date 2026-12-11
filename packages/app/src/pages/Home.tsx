import { Crystal } from "../components/Crystal";
import { ElementTag } from "../components/ElementTag";
import { Monolith } from "../components/Monolith";
import { Season } from "../components/Season";
import { ELEMENTS, ELEMENT_NAMES, beatenBy, beats } from "../elements";
import { Link, PATHS, type Path } from "../router";
import "./Home.css";

/**
 * The home view: the Monolith (SEASON0.md §4). It introduces the garden, its three elements and its four places,
 * in the words of RULES.md, and shows the season in progress. T15 fills it with the rest of the world's state.
 *
 * Each of the four places becomes a link when its page exists: La Forgia and the Santuario lead to the player's
 * crystals (T12, T13), L'Arena to its page (T14); the Classifica follows with T15.
 */
export function Home() {
  return (
    <>
      <section className="hero" aria-labelledby="monolito">
        <div className="page hero__inner">
          <div className="hero__text">
            <p className="eyebrow">L'Ethereum degli alchimisti</p>
            <h1 id="monolito" className="hero__title" tabIndex={-1}>
              Il Monolito
            </h1>
            <p className="lead">
              Al centro del giardino sorge il Monolito, un cristallo di Ethereum. Ogni cristallo forgiato intorno a lui
              gli affida la sua carica, e il Monolito irradia energia a tutti i cristalli in parti uguali: il MANA.
            </p>
            <p>
              Gli alchimisti spendono il MANA per rafforzare i cristalli nel Santuario e lo mettono in palio nell'Arena.
              Il giardino tiene il punteggio; il livello e il MANA di un cristallo li legge solo chi lo possiede,
              l'elemento anche chi lo ha posseduto.
            </p>
            <dl className="stats">
              <Season />
            </dl>
          </div>
          <div className="hero__art">
            <Monolith label="Il Monolito: un grande cristallo sospeso sopra il suo piedistallo, sotto l'arco del giardino." />
          </div>
        </div>
      </section>

      <section className="page section" aria-labelledby="elementi">
        <header className="section__header">
          <p className="eyebrow">Gli elementi</p>
          <h2 id="elementi">Fuoco, Terra, Acqua</h2>
          <p className="lead">
            Alla nascita ogni cristallo riceve un elemento estratto a sorte, in segreto, sulla blockchain: una
            possibilità su tre. Nessuno lo sceglie, nemmeno chi lo forgia. L'elemento non cambia mai: è la natura del
            cristallo e la sua mossa nell'Arena.
          </p>
        </header>

        {/* In Garden's order, so that each element beats the next one round the triangle. */}
        <ul className="elements" role="list">
          {ELEMENTS.map((element) => (
            <li key={element} className={`card element-card element-card--${element}`}>
              <div className={`element-card__stage crystal-stage crystal-stage--${element}`}>
                <Crystal kind={element} size={112} />
              </div>
              <h3 className="element-card__name">
                <ElementTag element={element} />
              </h3>
              <p>
                Batte {ELEMENT_NAMES[beats(element)].the}.
                <br />
                Perde con {ELEMENT_NAMES[beatenBy(element)].the}.
              </p>
            </li>
          ))}
        </ul>
        <p className="elements__mirror muted">
          Tra due cristalli dello stesso elemento vince il livello più alto; a parità di livello decide una moneta
          cifrata.
        </p>

        <div className="card element-card element-card--sealed">
          <div className="element-card__stage crystal-stage crystal-stage--sealed">
            <Crystal kind="sealed" size={112} />
          </div>
          <h3>Velato</h3>
          <p>
            Così il giardino mostra un cristallo di cui non conosci i segreti. Il livello e il MANA li legge solo chi lo
            possiede, l'elemento solo chi lo possiede o lo ha posseduto. Un duello pubblica chi ha vinto e chi ha perso,
            e nient'altro.
          </p>
        </div>
      </section>

      <section className="page section" aria-labelledby="luoghi">
        <header className="section__header">
          <p className="eyebrow">Il giardino</p>
          <h2 id="luoghi">Intorno al Monolito</h2>
        </header>
        <ol className="places" role="list">
          {PLACES.map((place, index) => (
            <li key={place.name} className="card place">
              <p className="place__number" aria-hidden="true">
                {ROMAN[index]}
              </p>
              <h3>{place.to ? <Link to={place.to}>{place.name}</Link> : place.name}</h3>
              <p className="muted">{place.text}</p>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

/** In the order a player meets them: a crystal is forged, raised, brought to duel, and ranked. */
const PLACES: readonly { name: string; text: string; to?: Path }[] = [
  {
    name: "La Forgia",
    to: PATHS.crystals,
    text: "Forgia un cristallo pagando la carica, uguale per tutti. Quando lo frantumi, la carica torna a te.",
  },
  {
    name: "Santuario",
    to: PATHS.crystals,
    text: "Spendi MANA per far salire di livello i tuoi cristalli: da fuori, una salita non si distingue da una pausa.",
  },
  {
    name: "L'Arena",
    to: PATHS.arena,
    text: "Porta un cristallo in duello: il suo elemento è la tua mossa. Il duello rivela solo chi ha vinto.",
  },
  {
    name: "Classifica",
    text: "Le vittorie nell'Arena fanno la classifica della stagione. Alla chiusura, i primi tre si dividono il centro.",
  },
];

const ROMAN = ["I", "II", "III", "IV"] as const;
