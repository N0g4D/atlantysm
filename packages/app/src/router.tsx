import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";

/**
 * The app's pages, by path. Each place of the garden gets its own path as its task builds it (TASKS.md T12 to T15).
 * La Forgia and the Santuario are one page, the player's crystals: a crystal is forged, read and attuned in one place.
 * L'Arena is the lobbies and the duels (T14).
 *
 * A router of a few lines rather than a library: the app has a few pages, and a new dependency would make pnpm resolve
 * the frozen MVP's packages again (SEASON0.md §3, the lockfile). The paths are real paths, so a server must answer
 * every one of them with `index.html`: Vite does in development and preview, and Vercel needs its rewrite (T16).
 */
export const PATHS = {
  home: "/",
  crystals: "/cristalli",
  arena: "/arena",
} as const;

export type Path = (typeof PATHS)[keyof typeof PATHS];

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

/** The path in the address bar, without a trailing slash: `/cristalli/` is `/cristalli`. */
function currentPath(): string {
  const path = window.location.pathname;
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

/** The path the page is on, kept in step with the address bar and with the browser's back and forward buttons. */
export function usePath(): string {
  return useSyncExternalStore(subscribe, currentPath);
}

/** Goes to another page of the app without reloading it, so the wallet's connection and every state stay as they are. */
export function navigate(to: string): void {
  if (to === currentPath() && window.location.hash === "") return;
  window.history.pushState(null, "", to);
  for (const listener of listeners) listener();
  window.scrollTo(0, 0);
}

/**
 * A link to a page of the app. A plain click stays in the app; a click that asks for a new tab or window, or a link
 * with a target, is left to the browser.
 */
export function Link({ to, onClick, ...rest }: { to: Path } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || rest.target) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  }
  return <a href={to} onClick={follow} {...rest} />;
}
