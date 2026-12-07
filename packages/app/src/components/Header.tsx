import { MonolithSign } from "./Monolith";
import { Wallet } from "./Wallet";
import "./Header.css";

/** The garden's header: the wordmark, the season's world, and the wallet. */
export function Header() {
  return (
    <header className="site-header">
      <div className="page site-header__inner">
        <a className="wordmark" href="/">
          <MonolithSign />
          <span className="wordmark__name">Atlantysm</span>
        </a>
        <p className="site-header__world">Season 0 · Sepolia</p>
        <Wallet />
      </div>
    </header>
  );
}
