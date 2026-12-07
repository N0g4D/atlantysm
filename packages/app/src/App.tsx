import { useEffect, useRef } from "react";
import { Footer } from "./components/Footer";
import { Header } from "./components/Header";
import { Crystals } from "./pages/Crystals";
import { Home } from "./pages/Home";
import { NotFound } from "./pages/NotFound";
import { PATHS, usePath } from "./router";

/** The title of each page, for the browser's tab and history. */
const TITLES: Record<string, string> = {
  [PATHS.home]: "Atlantysm",
  [PATHS.crystals]: "I tuoi cristalli · Atlantysm",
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

  return (
    <>
      <Header />
      <main ref={main}>
        {path === PATHS.home ? <Home /> : path === PATHS.crystals ? <Crystals /> : <NotFound />}
      </main>
      <Footer />
    </>
  );
}
