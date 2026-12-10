import { Link, PATHS } from "../router";

/** A path the app has no page for, such as a place of the garden that a later task builds. */
export function NotFound() {
  return (
    <section className="page page-intro" aria-labelledby="non-trovata">
      <p className="eyebrow">Pagina non trovata</p>
      <h1 id="non-trovata" tabIndex={-1}>
        Qui il giardino non ha ancora nulla
      </h1>
      <p className="lead">
        <Link to={PATHS.home}>Torna al Monolito</Link>.
      </p>
    </section>
  );
}
