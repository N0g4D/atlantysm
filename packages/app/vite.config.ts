import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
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
