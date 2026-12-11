import { appChain } from "../chain";
import { Link, PATHS, usePath, type Path } from "../router";
import { MonolithSign } from "./Monolith";
import { Wallet } from "./Wallet";
import "./Header.css";

/**
 * The places a player can go, in the order of the home view's colonnade. A place joins the list when its page exists:
 * La Forgia and the Santuario share the page of the player's crystals (T12, T13), then L'Arena (T14); the Classifica
 * comes with T15.
 */
const NAV: readonly { to: Path; label: string }[] = [
  { to: PATHS.crystals, label: "I tuoi cristalli" },
  { to: PATHS.arena, label: "L'Arena" },
];

/** The garden's header: the wordmark, the places, the season's world, and the wallet. */
export function Header() {
  const path = usePath();
  return (
    <header className="site-header">
      <div className="page site-header__inner">
        <Link className="wordmark" to={PATHS.home} aria-current={path === PATHS.home ? "page" : undefined}>
          <MonolithSign />
          <span className="wordmark__name">Atlantysm</span>
        </Link>
        <nav className="site-nav" aria-label="Luoghi del giardino">
          <ul role="list">
            {NAV.map((item) => (
              <li key={item.to}>
                <Link to={item.to} aria-current={path === item.to ? "page" : undefined}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <p className="site-header__world">Season 0 · {appChain.name}</p>
        <Wallet />
      </div>
    </header>
  );
}
