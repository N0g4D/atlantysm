import { useEffect, useRef } from "react";
import { Footer } from "./components/Footer";
import { Header } from "./components/Header";
import { Arena } from "./pages/Arena";
import { Crystals } from "./pages/Crystals";
import { Home } from "./pages/Home";
import { NotFound } from "./pages/NotFound";
import { Ranking } from "./pages/Ranking";
import { PATHS, usePath } from "./router";

/** The title of each page, for the browser's tab and history. */
const TITLES: Record<string, string> = {
  [PATHS.home]: "Atlantysm",
  [PATHS.crystals]: "I tuoi cristalli · Atlantysm",
  [PATHS.arena]: "L'Arena · Atlantysm",
  [PATHS.ranking]: "Classifica · Atlantysm",
};

/** The page at each path. */
const PAGES: Record<string, () => JSX.Element> = {
  [PATHS.home]: Home,
  [PATHS.crystals]: Crystals,
  [PATHS.arena]: Arena,
  [PATHS.ranking]: Ranking,
};

/** The garden: its header, the page in view, and its footer. */
export function App() {
  const path = usePath();
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);

  useEffect(() => {
    document.title = TITLES[path] ?? "Pagina non trovata · Atlantysm";
    // After a move within the app, a screen reader starts again from the new page's title, as after a page load.
    // On the first load the browser has already put it there.
    if (first.current) {
      first.current = false;
      return;
    }
    main.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, [path]);

  const Page = PAGES[path] ?? NotFound;
  return (
    <>
      <Header />
      <main ref={main}>
        <Page />
      </main>
      <Footer />
    </>
  );
}
