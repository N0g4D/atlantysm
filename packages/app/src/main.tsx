import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Providers } from "./providers";
import "./index.css";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element.");

// No <StrictMode>. In development it unmounts every component once and mounts it again, and ZamaProvider (react-sdk
// 3.9.0) disposes its SDK on unmount: the SDK drops its subscription to the wallet and never takes it back. It would
// then miss account changes, and keep the previous account's permits and decrypted values, which SEASON0.md §4 wants
// wiped.
createRoot(root).render(
  <Providers>
    <App />
  </Providers>,
);
