import { Season } from "./components/Season";
import { Wallet } from "./components/Wallet";

/** The scaffold of T10: a wallet on Sepolia, and the season Garden is in. The pages follow T11's visual identity. */
export function App() {
  return (
    <main className="app">
      <header>
        <h1>Atlantysm</h1>
        <p className="tagline">Season 0 · cristalli confidenziali su Sepolia</p>
      </header>
      <Wallet />
      <Season />
    </main>
  );
}
