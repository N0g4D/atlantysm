/**
 * The app's end-to-end test: the page of the player's crystals (T12, T13) in a real browser, against Season 0's Garden
 * on a local anvil with Zama's cleartext stack, with a simulated wallet.
 *
 *     pnpm --filter app e2e
 *
 * It starts a node of its own (`pnpm --filter garden anvil`, on a free port, with its settings in a file of its own),
 * the app's dev server in its anvil mode, and headless Chrome, which it drives over the DevTools protocol. The wallet is
 * scripts/e2e-wallet.js, injected before the page loads: anvil signs for its unlocked test accounts, and no key is
 * involved. It needs Foundry, Garden's build, and Chrome (`CHROME_PATH`, or where Chrome is installed on macOS and
 * Linux).
 *
 * What it checks is SEASON0.md §4 as the player meets it:
 * - nothing is decrypted, and the wallet asks for nothing, until the player clicks;
 * - a reload forgets every value, and the permit kept by the SDK spares a second signature;
 * - another account or another chain sees nothing of what was decrypted, and the SDK's permit goes with the account;
 * - new handles from elsewhere are read again without a signature;
 * - no transaction carries a gas limit, and a double click sends one;
 * - nothing decrypted reaches IndexedDB;
 * - the forge, the Santuario (a refused rise, a rise, a hold), the Arena's lock and the shatter work, with the charge
 *   and the costs read from Garden;
 * - the home's sentence on secrecy, the links, and where the focus goes.
 *
 * The stack encrypts nothing, so this says that the app and Garden agree, not that Zama's relayer answers: that is for
 * Sepolia (SEASON0.md §5, "Mocks are not production").
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeFunctionData, type Address, type Hex } from "viem";
import { gardenAbi } from "../src/garden/abi.js";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GARDEN = resolve(APP, "../garden");
// Anvil's first two test accounts, published with Foundry: anvil signs for them, and no key is used here.
const A: Address = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const B: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const CHARGE_TEXT = "Forgia per 0,01 ETH";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const children: ChildProcess[] = [];
const results: { ok: boolean; what: string }[] = [];

function check(condition: unknown, what: string, detail?: unknown): void {
  results.push({ ok: Boolean(condition), what });
  const note = detail === undefined ? "" : ` (${typeof detail === "string" ? detail : JSON.stringify(detail)})`;
  console.log(`${condition ? "  ok" : "FAIL"}: ${what}${condition ? "" : note}`);
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (address && typeof address === "object" ? done(address.port) : fail(new Error("no port"))));
    });
  });
}

function chromePath(): string {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  const found = candidates.find((path): path is string => path !== undefined && existsSync(path));
  if (!found) throw new Error("No Chrome found: set CHROME_PATH.");
  return found;
}

async function waitFor<T>(what: string, probe: () => Promise<T | undefined | null | false>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  for (;;) {
    try {
      const value = await probe();
      if (value) return value;
      last = value;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("the node's launcher stopped")) throw error;
      if (error instanceof Error && error.message.startsWith("Chrome")) throw error;
      last = error instanceof Error ? error.message : error;
    }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what} (last: ${String(last).slice(0, 300)})`);
    await sleep(100);
  }
}

// ── The node and the dev server ──────────────────────────────────────────────────────────────────────────────

async function startNode(work: string): Promise<{ rpcUrl: string; env: Record<string, string> }> {
  const envFile = join(work, "anvil.env");
  const node = spawn(join(GARDEN, "node_modules/.bin/tsx"), ["script/anvil.ts"], {
    cwd: GARDEN,
    env: { ...process.env, ANVIL_PORT: String(await freePort()), ANVIL_ENV_FILE: envFile },
    stdio: ["ignore", "inherit", "inherit"],
  });
  children.push(node);
  let exited: number | null | undefined;
  node.once("exit", (code) => (exited = code));
  await waitFor(
    "the local node",
    async () => {
      if (exited !== undefined) throw new Error(`the node's launcher stopped (exit code ${exited})`);
      return existsSync(envFile) && readFileSync(envFile, "utf8").includes("VITE_GARDEN_ADDRESS=");
    },
    5 * 60_000,
  );
  const env = Object.fromEntries(
    readFileSync(envFile, "utf8")
      .split("\n")
      .filter((line) => line.startsWith("VITE_"))
      .map((line) => line.split("=", 2) as [string, string]),
  );
  const rpcUrl = env.VITE_LOCAL_RPC_URL;
  if (!rpcUrl || !env.VITE_GARDEN_ADDRESS) throw new Error(`The node wrote no settings to ${envFile}.`);
  return { rpcUrl, env };
}

async function startApp(env: Record<string, string>): Promise<string> {
  const port = await freePort();
  // Variables in the environment win over Vite's env files, so a developer's own .env.anvil.local is left alone.
  const vite = spawn(
    join(APP, "node_modules/.bin/vite"),
    ["--mode", "anvil", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    { cwd: APP, env: { ...process.env, ...env }, stdio: ["ignore", "ignore", "inherit"] },
  );
  children.push(vite);
  const url = `http://127.0.0.1:${port}`;
  await waitFor("the dev server", async () => (await fetch(url)).ok, 60_000);
  return url;
}

// ── Chrome over the DevTools protocol ────────────────────────────────────────────────────────────────────────

interface Socket {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
}
// Node 24 has a WebSocket of its own; the workspace's @types/node 20 does not declare it.
const WebSocketCtor = (globalThis as unknown as { WebSocket: new (url: string) => Socket }).WebSocket;

class Page {
  private next = 0;
  private pending = new Map<number, { done: (value: unknown) => void; fail: (error: Error) => void }>();
  readonly errors: string[] = [];

  private broken: Error | undefined;

  private constructor(private socket: Socket) {
    // A crashed renderer or a closed socket answers nothing: everything waiting fails at once, so that the test reports
    // where it was and the cleanup runs, rather than hanging until CI's limit.
    const breakAll = (why: string) => {
      this.broken = new Error(`Chrome: ${why}`);
      for (const { fail } of this.pending.values()) fail(this.broken);
      this.pending.clear();
    };
    socket.onclose = () => breakAll("the DevTools socket closed");
    socket.onerror = () => breakAll("the DevTools socket failed");
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data));
      const waiting = message.id !== undefined ? this.pending.get(message.id) : undefined;
      if (waiting) {
        this.pending.delete(message.id);
        if (message.error) waiting.fail(new Error(JSON.stringify(message.error)));
        else waiting.done(message.result);
      } else if (message.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(message.params.type)) {
        const text = message.params.args.map(
          (arg: { value?: unknown; description?: string }) => arg.value ?? arg.description,
        );
        this.errors.push(`console ${message.params.type}: ${text.join(" ").slice(0, 300)}`);
      } else if (message.method === "Inspector.targetCrashed" || message.method === "Inspector.detached") {
        breakAll(message.method);
      } else if (message.method === "Runtime.exceptionThrown") {
        const details = message.params.exceptionDetails;
        this.errors.push(`exception: ${(details.exception?.description ?? details.text).slice(0, 300)}`);
      }
    };
  }

  static async open(chrome: string, profile: string): Promise<Page> {
    const port = await freePort();
    const args = [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
    ];
    // Linux CI runners refuse Chrome's sandbox to an unprivileged user.
    if (process.platform === "linux") args.push("--no-sandbox");
    children.push(spawn(chrome, [...args, "about:blank"], { stdio: "ignore" }));
    const target = await waitFor("Chrome", async () => {
      const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as {
        type: string;
        webSocketDebuggerUrl: string;
      }[];
      return targets.find((t) => t.type === "page");
    });
    const socket = new WebSocketCtor(target.webSocketDebuggerUrl);
    await new Promise<void>((done, fail) => {
      socket.onopen = () => done();
      socket.onerror = () => fail(new Error("Chrome's DevTools socket did not open"));
    });
    const page = new Page(socket);
    await page.send("Runtime.enable");
    await page.send("Page.enable");
    await page.send("Inspector.enable");
    return page;
  }

  send(method: string, params: object = {}): Promise<any> {
    if (this.broken) return Promise.reject(this.broken);
    const id = ++this.next;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((done, fail) => {
      // No call to the browser takes a minute; one that does has hung.
      const timer = setTimeout(() => {
        this.pending.delete(id);
        fail(new Error(`Chrome: no answer to ${method} in 60 s`));
      }, 60_000);
      this.pending.set(id, {
        done: (value) => {
          clearTimeout(timer);
          done(value);
        },
        fail: (error) => {
          clearTimeout(timer);
          fail(error);
        },
      });
    });
  }

  async eval<T = any>(expression: string): Promise<T> {
    const result = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result.value as T;
  }

  until(what: string, expression: string, ms?: number): Promise<unknown> {
    return waitFor(what, () => this.eval(expression), ms);
  }

  async load(url: string): Promise<void> {
    await this.send("Page.navigate", { url });
    await this.until(`the page at ${url}`, "document.readyState === 'complete' && !!document.querySelector('main h1')");
  }

  close(): void {
    this.socket.close();
  }
}

/** Helpers the test calls inside the page. */
const HELPERS = `window.__t = {
  text: () => document.querySelector("main")?.innerText ?? "",
  card: (n) => [...document.querySelectorAll("article.crystal-card")]
    .find((a) => a.querySelector("h3")?.textContent.trim() === "Cristallo n. " + n),
  cardText: (n) => window.__t.card(n)?.innerText ?? null,
  button: (label, root) => [...(root ?? document).querySelectorAll("button, a")].find((b) => b.textContent.trim() === label),
  click(label, root) {
    const control = window.__t.button(label, root);
    if (!control) throw new Error("no control " + label);
    if (control.disabled) throw new Error("disabled " + label);
    // A click focuses the button it lands on before the page sees it, as a pointer's does.
    control.focus();
    control.click();
    return true;
  },
  clickIn: (n, label) => window.__t.click(label, window.__t.card(n)),
  signatures: () => window.__mockWallet.log.filter((e) => e.method === "eth_signTypedData_v4").length,
  sends: () => window.__mockWallet.log.filter((e) => e.method === "eth_sendTransaction"),
};`;

// ── The flow ─────────────────────────────────────────────────────────────────────────────────────────────────

async function play(page: Page, app: string, rpcUrl: string, garden: Address): Promise<void> {
  const rpc = async (method: string, params: unknown[] = []): Promise<any> => {
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const body = (await response.json()) as { result?: unknown; error?: { message: string } };
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
    return body.result;
  };
  const warp = async (seconds: number) => {
    await rpc("evm_increaseTime", [seconds]);
    await rpc("evm_mine");
  };
  // Calls made outside the page, as another of the player's tools would: anvil signs for its unlocked account.
  const sendAs = async (from: Address, data: Hex) => {
    const hash = await rpc("eth_sendTransaction", [{ from, to: garden, data, gas: "0x2dc6c0" }]);
    const receipt = await waitFor("a receipt", () => rpc("eth_getTransactionReceipt", [hash]));
    if (receipt.status !== "0x1") throw new Error(`${hash} reverted`);
  };
  const lobby = (functionName: "openLobby" | "cancelLobby", args: readonly bigint[]) =>
    encodeFunctionData({ abi: gardenAbi, functionName, args } as Parameters<typeof encodeFunctionData>[0]);
  const signatures = () => page.eval<number>("window.__t.signatures()");
  const cardText = (n: number) => page.eval<string>(`window.__t.cardText(${n})`);
  // The transactions the page sent since it last loaded (the wallet's log starts again on every load): how many, and
  // that none carried a gas limit. The wallet fills one in only when the page sent none.
  const gasless = async (expected: number, what: string) => {
    const sent =
      await page.eval<{ params: [{ gas?: string }]; ok?: boolean; filledGas?: unknown }[]>("window.__t.sends()");
    const none = sent.every((tx) => tx.params[0].gas === undefined && (tx.ok === false || tx.filledGas !== undefined));
    check(sent.length === expected && none, `${what}: ${expected} transactions, none with a gas limit`, sent.length);
  };
  // A sealed card stays sealed: nothing decrypts it by itself, even when a permit would need no signature. The quiet
  // re-read of new handles takes well under a second on the local stack.
  const staysSealed = async (n: number, what: string) => {
    await sleep(3_000);
    const text = await cardText(n);
    const offered = await page.eval<boolean>(`!!window.__t.button("Decifra", window.__t.card(${n}))`);
    check(text?.includes("Velato") && !/Fuoco|Terra|Acqua|di 10/.test(text) && offered, what);
  };

  // 1. The home: the sentence that previous owners keep the element, and the places that lead to the page.
  await page.load(`${app}/`);
  const home = await page.eval<string>("window.__t.text()");
  check(
    home.includes(
      "il livello e il MANA di un cristallo li legge solo chi lo possiede, l'elemento anche chi lo ha posseduto",
    ),
    "home: the sentence on secrecy follows the Velato card",
  );
  const links = await page.eval<string[]>(
    `[...document.querySelectorAll(".place h3 a")].map((a) => a.textContent + " " + a.getAttribute("href"))`,
  );
  check(
    links.join() === "La Forgia /cristalli,Santuario /cristalli",
    "home: La Forgia and Santuario lead to the page",
    links,
  );

  // 2. The page, through the place's link: its title takes the focus.
  await page.eval(`document.querySelector(".place h3 a").click()`);
  await page.until("the crystals page", "location.pathname === '/cristalli'");
  check(
    await page.eval("document.activeElement === document.querySelector('main h1')"),
    "the page's title takes the focus",
  );
  check((await page.eval("document.title")) === "I tuoi cristalli · Atlantysm", "the page's title in the tab");
  check(
    await page.eval("window.__t.text().includes('Collega il wallet per forgiare')"),
    "without a wallet, it asks to connect",
  );

  // 3. Connect and forge, with a double click: one transaction, no gas limit, the charge read from Garden.
  await page.eval("window.__t.click('Collega il wallet', document.querySelector('main'))");
  await page.eval("localStorage.setItem('e2e.authorized', '1')");
  await page.until("the empty list", "window.__t.text().includes('Non hai ancora cristalli')");
  await page.until("the charge", `!!window.__t.button(${JSON.stringify(CHARGE_TEXT)})`);
  check(await page.eval("window.__t.text().includes('100 MANA al giorno')"), "the flow of MANA is read from Garden");
  await page.eval(
    `(() => { const b = window.__t.button(${JSON.stringify(CHARGE_TEXT)}); b.click(); b.click(); return 1; })()`,
  );
  await page.until("the forged notice", "window.__t.text().includes('Il cristallo n. 1 è nato')");
  await sleep(1_500);
  await gasless(1, "a double click on Forgia");
  const forged = await page.eval<{ params: [{ value?: string }] }[]>("window.__t.sends()");
  check(BigInt(forged[0]?.params[0].value ?? 0) === 10n ** 16n, "the value is CHARGE()");
  const sealed = await cardText(1);
  check(
    sealed.includes("Velato") && sealed.includes("cifrato") && !/Fuoco|Terra|Acqua/.test(sealed),
    "a new crystal is sealed",
  );
  check(await page.eval("!!window.__t.card(1).querySelector('.crystal--sealed')"), "and drawn as the dodecahedron");
  check((await signatures()) === 0, "nothing asks for a signature before Decifra");

  // 4. Decrypt on a click: one signature, the focus on the card, the values said.
  await page.eval("window.__t.clickIn(1, 'Decifra')");
  await page.until("card 1 decrypted", "window.__t.cardText(1).includes('di 10')");
  let text = await cardText(1);
  const element = /Fuoco|Terra|Acqua/.exec(text)?.[0];
  check(element && text.includes("1 di 10") && /MANA\s*0/.test(text), "decrypted: its element, level 1 of 10, 0 MANA");
  check((await signatures()) === 1, "one permit signature");
  check(
    await page.eval("document.activeElement === window.__t.card(1).querySelector('h3')"),
    "the focus stays on the card",
  );
  check(
    (await page.eval<string>("window.__t.card(1).querySelector('[role=status]').textContent")).startsWith(
      "Cristallo n. 1 decifrato: ",
    ),
    "the values are said in the card's status region",
  );
  const solid = { Fuoco: "fire", Terra: "earth", Acqua: "water" }[element ?? "Fuoco"];
  check(
    await page.eval(`!!window.__t.card(1).querySelector('.crystal--${solid}')`),
    "the crystal takes its element's solid",
  );
  check(text.includes("Salire al livello 2 costa 50 MANA") && text.includes("sarebbe rifiutata"), "the cost of a rise");

  // 5. A rise without MANA is refused, and only the owner is told.
  await page.eval("window.__t.clickIn(1, 'Sali')");
  await page.until("the refused rise", "window.__t.cardText(1).includes('Salita rifiutata')", 60_000);
  text = await cardText(1);
  check(
    text.includes("Salita rifiutata: il MANA non bastava") && text.includes("1 di 10"),
    "a rise without MANA is refused",
  );
  check((await signatures()) === 1, "reading the new values needs no new signature");
  await gasless(2, "a forge and a refused rise");

  // 6. Twelve hours later, a reload: sealed again, and the kept permit spares a signature.
  await warp(12 * 3600);
  await page.load(`${app}/cristalli`);
  await page.until("card 1 after the reload", "window.__t.cardText(1)?.includes('Velato')");
  await staysSealed(1, "after a reload nothing is decrypted, although the kept permit would allow it");
  check((await signatures()) === 0, "and the wallet was asked for nothing");
  await page.eval("window.__t.clickIn(1, 'Decifra')");
  await page.until("card 1 decrypted again", "window.__t.cardText(1).includes('di 10')");
  check((await signatures()) === 0, "the permit kept by the SDK covers it: no signature");
  check(/MANA\s*50/.test(await cardText(1)), "twelve hours accrue 50 MANA");

  // 7. A rise, then a hold.
  await page.eval("window.__t.clickIn(1, 'Sali')");
  await page.until("the rise", "window.__t.cardText(1).includes('Salita riuscita')", 60_000);
  text = await cardText(1);
  check(
    text.includes("Salita riuscita: il cristallo è al livello 2 e ha speso 50 MANA.") && text.includes("2 di 10"),
    "a rise",
  );
  await page.eval("window.__t.clickIn(1, 'Resta')");
  await page.until("the hold", "window.__t.cardText(1).includes('Pausa')", 60_000);
  check((await cardText(1)).includes("Pausa: il cristallo resta al livello 2, senza spendere MANA."), "a hold");
  await gasless(2, "a rise and a hold");

  // 8. New handles from elsewhere (a lobby takes the stake from the MANA) are read again quietly.
  const before = await signatures();
  await sendAs(A, lobby("openLobby", [1n, 10n]));
  await page.until(
    "card 1 read again",
    "window.__t.cardText(1).includes('Aspetta') && window.__t.cardText(1).includes('2 di 10')",
    90_000,
  );
  check((await signatures()) === before, "new handles are decrypted again without a signature");
  check(
    await page.eval("window.__t.button('Frantuma', window.__t.card(1)).disabled"),
    "a crystal waiting in the Arena cannot be shattered",
  );

  // 9. A second crystal, which stays sealed.
  await page.eval(`window.__t.click(${JSON.stringify(CHARGE_TEXT)})`);
  await page.until("card 2", "window.__t.cardText(2)?.includes('Velato')");
  if (process.env.E2E_SHOTS) await screenshots(page, process.env.E2E_SHOTS);

  // 10. Another account sees nothing of A's; back on A, everything is sealed, and the SDK asks for a new permit.
  await page.eval(`localStorage.setItem('e2e.account', '${B}'); window.__mockWallet.setAccount('${B}')`);
  await page.until("B's empty list", "window.__t.text().includes('Non hai ancora cristalli')");
  check(
    !/Fuoco|Terra|Acqua|2 di 10|Salita|Pausa/.test(await page.eval("window.__t.text()")),
    "another account sees nothing",
  );
  await page.eval(`localStorage.setItem('e2e.account', '${A}'); window.__mockWallet.setAccount('${A}')`);
  await page.until(
    "A's crystals",
    "window.__t.cardText(1)?.includes('Velato') && window.__t.cardText(2)?.includes('Velato')",
  );
  check(
    !/Fuoco|Terra|Acqua|Salita|Pausa/.test(await page.eval("window.__t.text()")),
    "back on A, everything is sealed",
  );
  const beforeSwitch = await signatures();
  await page.eval("window.__t.clickIn(1, 'Decifra')");
  await page.until("card 1 decrypted on A", "window.__t.cardText(1).includes('2 di 10')");
  check((await signatures()) === beforeSwitch + 1, "the account change took the permit with it");

  // 11. Another chain: nothing shows; back, everything is sealed, and the permit is still there.
  await page.eval("window.__mockWallet.setChain('0x1')");
  await page.until("the other chain", 'window.__t.text().includes("Il wallet è su un\'altra rete")');
  check(!/Fuoco|Terra|Acqua|2 di 10/.test(await page.eval("window.__t.text()")), "on another chain nothing shows");
  await page.eval("window.__mockWallet.setChain('0x7a69')");
  await page.until("card 1 sealed again", "window.__t.cardText(1)?.includes('Velato')");
  await staysSealed(1, "back on the chain nothing is decrypted, although the permit is still there");
  const beforeChain = await signatures();
  await page.eval("window.__t.clickIn(1, 'Decifra')");
  await page.until("card 1 decrypted after the chain", "window.__t.cardText(1).includes('2 di 10')");
  check((await signatures()) === beforeChain, "a chain change keeps the permit");

  // 12. Shatter: the question, a refusal in the wallet, then for real; then the other, once its lobby is cancelled.
  await page.eval("window.__t.clickIn(2, 'Frantuma')");
  await page.until("the question", "window.__t.cardText(2).includes('Non si torna indietro')");
  check((await cardText(2)).includes("La carica, 0,01 ETH, torna a te"), "the question names the charge");
  check(
    await page.eval("document.activeElement?.textContent === 'Annulla'"),
    "the question takes the focus to Annulla",
  );
  check(
    await page.eval(
      "(() => { const b = window.__t.button('Decifra', window.__t.card(2)); return b.disabled && b.classList.contains('secondary'); })()",
    ),
    "while it is open, Decifra steps back",
  );
  await page.eval("window.__mockWallet.rejectNext('eth_sendTransaction')");
  await page.eval("window.__t.clickIn(2, 'Frantuma')");
  await page.until("the refusal", "window.__t.cardText(2).includes('richiesta rifiutata nel wallet')");
  check(
    await page.eval("document.activeElement?.textContent === 'Frantuma'"),
    "after a refusal the focus is back on Frantuma",
  );
  await page.eval("window.__t.clickIn(2, 'Frantuma')");
  await page.until("the question again", "window.__t.cardText(2).includes('Non si torna indietro')");
  await page.eval("window.__t.clickIn(2, 'Frantuma')");
  await page.until(
    "card 2 shattered",
    "!window.__t.card(2) && window.__t.text().includes('Il cristallo n. 2 è andato in frantumi: la carica, 0,01 ETH, è tornata a te.')",
  );
  check(await page.eval("document.activeElement?.id === 'elenco'"), "after a shatter the focus is on the list's title");
  await gasless(5, "a rise, a hold, a forge and two shatters, one refused");
  await warp(24 * 3600 + 60);
  await sendAs(A, lobby("cancelLobby", [1n]));
  await page.load(`${app}/cristalli`);
  await page.until(
    "card 1 free",
    "window.__t.cardText(1) && !window.__t.button('Frantuma', window.__t.card(1)).disabled",
  );
  await page.eval("window.__t.clickIn(1, 'Frantuma')");
  await page.eval("window.__t.clickIn(1, 'Frantuma')");
  await page.until("every crystal shattered", "window.__t.text().includes('Non hai ancora cristalli')");
  await gasless(1, "the last shatter");
  check(BigInt(await rpc("eth_getBalance", [garden, "latest"])) === 0n, "both charges came back: Garden holds no ETH");

  // 13. Nothing decrypted reached the disk.
  const keys = await page.eval<string[]>(`new Promise((done, fail) => {
    const open = indexedDB.open("CredentialStore");
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const db = open.result;
      if (![...db.objectStoreNames].includes("credentials")) return done([]);
      const read = db.transaction("credentials").objectStore("credentials").getAllKeys();
      read.onsuccess = () => done(read.result.map(String));
      read.onerror = () => fail(read.error);
    };
  })`);
  check(
    keys.some((key) => key.startsWith("permits")),
    "IndexedDB holds the permit",
    keys,
  );
  check(!keys.some((key) => key.startsWith("zama:decrypt")), "and no decrypted value", keys);
}

async function screenshots(page: Page, folder: string): Promise<void> {
  for (const [name, width, height, mobile] of [
    ["crystals-desktop", 1440, 900, false],
    ["crystals-mobile", 390, 844, true],
  ] as const) {
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
    await sleep(400);
    const { contentSize } = await page.send("Page.getLayoutMetrics");
    const shot = await page.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height: Math.ceil(contentSize.height), scale: 1 },
    });
    writeFileSync(join(folder, `${name}.png`), Buffer.from(shot.data, "base64"));
  }
  await page.send("Emulation.clearDeviceMetricsOverride");
}

async function main(): Promise<void> {
  const work = mkdtempSync(join(tmpdir(), "atlantysm-e2e-"));
  let page: Page | undefined;
  try {
    const { rpcUrl, env } = await startNode(work);
    const app = await startApp(env);
    page = await Page.open(chromePath(), join(work, "chrome"));
    await page.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const wallet = readFileSync(join(APP, "scripts/e2e-wallet.js"), "utf8");
    // The wallet remembers the page's connection and the account across reloads, as a real one does.
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__mockWalletConfig = { rpcUrl: ${JSON.stringify(rpcUrl)}, account: localStorage.getItem("e2e.account") || "${A}", chainId: "0x7a69", preAuthorized: localStorage.getItem("e2e.authorized") === "1" };\n${wallet}`,
    });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: HELPERS });
    await play(page, app, rpcUrl, env.VITE_GARDEN_ADDRESS as Address);
    check(page.errors.length === 0, "no console error, warning or exception", page.errors.slice(0, 5));
  } catch (error) {
    check(false, "the flow ran to the end", error instanceof Error ? error.message : String(error));
  } finally {
    page?.close();
    for (const child of children.reverse()) child.kill("SIGTERM");
    await sleep(500);
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
  process.exit(failed.length > 0 ? 1 : 0);
}

void main();
