import { sepolia } from "../chain";
import { gardenAddress } from "../env";
import { shortAddress } from "../format";
import "./Footer.css";

/** Where the game runs, and what it is worth: nothing, in Season 0 (RULES.md §8). */
export function Footer() {
  return (
    <footer className="site-footer">
      <div className="page site-footer__inner">
        {gardenAddress !== undefined && (
          <p>
            Garden{" "}
            <a
              href={`${sepolia.blockExplorers.default.url}/address/${gardenAddress}`}
              target="_blank"
              rel="noreferrer"
              title={gardenAddress}
            >
              <code>{shortAddress(gardenAddress)}</code>
            </a>{" "}
            su {sepolia.name}
          </p>
        )}
        <p>Season 0 si gioca su una rete di prova: niente di ciò che vi accade ha valore monetario.</p>
        <p>I segreti dei cristalli sono cifrati con FHEVM di Zama.</p>
      </div>
    </footer>
  );
}
