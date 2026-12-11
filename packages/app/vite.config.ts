import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * Writes `404.html`, a copy of `index.html`, next to it in the build. Vercel serves that file, with a 404 status, for
 * every path that is neither a file of the build nor one of the pages `vercel.json` rewrites (SEASON0.md §4, On
 * Vercel), so a wrong address gets the app's own page in Italian (`pages/NotFound.tsx`) rather than Vercel's. The
 * page's scripts are linked from the root (`/assets/…`), so the copy works at any depth.
 */
function notFoundPage(): Plugin {
  return {
    name: "atlantysm:not-found-page",
    apply: "build",
    // After Vite's own HTML plugin, which adds index.html to the bundle in the same hook.
    enforce: "post",
    generateBundle(_options, bundle) {
      const page = bundle["index.html"];
      if (page?.type !== "asset") this.error("index.html is missing from the bundle, so there is no 404.html to write");
      this.emitFile({ type: "asset", fileName: "404.html", source: page.source });
    },
  };
}

export default defineConfig({
  plugins: [react(), notFoundPage()],
  // Zama's SDK encrypts in a worker spawned as a module (`new Worker(new URL(...), { type: "module" })`), from the app's
  // own source so that `vite dev` finds it too (providers.tsx), so the build emits that worker as one.
  worker: { format: "es" },
  build: {
    rollupOptions: {
      onwarn(warning, warn) {
        // react-sdk 3.9.0 takes wagmi 3's getConnection and watchConnection when wagmi has them, and wagmi 2's
        // getAccount and watchAccount when it does not (`"getConnection" in actions`). On wagmi 2 Rollup sees the
        // lookup of a name that is not there, and warns about a fallback that is meant.
        const fallback = warning.code === "MISSING_EXPORT" && /^(getConnection|watchConnection)$/.test(warning.binding ?? "");
        if (fallback && warning.id?.includes("@zama-fhe/react-sdk")) return;
        warn(warning);
      },
    },
  },
});
