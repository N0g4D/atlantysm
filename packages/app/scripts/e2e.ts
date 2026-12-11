/**
 * The app's end-to-end test: the page of the player's crystals (T12, T13) and the Arena (T14) in a real browser,
 * against Season 0's Garden on a local anvil with Zama's cleartext stack, with a simulated wallet.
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
 * - in the Arena, two accounts duel up to the publication: a lobby opened within Garden's stake bounds, joined by the
 *   other account with its crystal, its result published with the KMS proof and found again by the other side, the
 *   stakes moved in the winner's MANA, a lobby cancelled once its timeout has passed, and a result published too late
 *   to count for its season, each with the deadline RULES.md §8 sets, read from Garden;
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
import { createPublicClient, encodeFunctionData, http, type Address, type Hex } from "viem";
import { gardenAbi } from "../src/garden/abi.js";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GARDEN = resolve(APP, "../garden");
// Anvil's first two test accounts, published with Foundry: anvil signs for them, and no key is used here.
const A: Address = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const B: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
// A third, which only watches the Arena.
const C: Address = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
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
  // The Arena's cards, by the title they carry: "Sfida n. 2", "Duello n. 1".
  article: (kind, n) => [...document.querySelectorAll("article")]
    .find((a) => a.querySelector("h3")?.textContent.trim() === kind + " n. " + n),
  articleText: (kind, n) => window.__t.article(kind, n)?.innerText ?? null,
  clickAt: (kind, n, label) => window.__t.click(label, window.__t.article(kind, n)),
  // Types into a field as a player would, so that React sees the change.
  fill(selector, value) {
    const field = document.querySelector(selector);
    if (!field) throw new Error("no field " + selector);
    const select = field instanceof HTMLSelectElement;
    const proto = select ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(field, value);
    field.dispatchEvent(new Event(select ? "change" : "input", { bubbles: true }));
    return true;
  },
  signatures: () => window.__mockWallet.log.filter((e) => e.method === "eth_signTypedData_v4").length,
  sends: () => window.__mockWallet.log.filter((e) => e.method === "eth_sendTransaction"),
};`;

// ── The flow ─────────────────────────────────────────────────────────────────────────────────────────────────

async function play(page: Page, app: string, rpcUrl: string, garden: Address): Promise<void> {
  const rpc = async (method: string, params: unknown[] = []): Promise<any> => {
    // A node that stops answering fails the step that asked, rather than hanging the run until CI's limit.
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(20_000),
    }).catch((error) => {
      throw new Error(`the node did not answer ${method}: ${String(error)}`);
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
  const sendAs = async (from: Address, data: Hex, value = 0n) => {
    const hash = await rpc("eth_sendTransaction", [
      { from, to: garden, data, gas: "0x2dc6c0", value: `0x${value.toString(16)}` },
    ]);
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
    links.join() === "La Forgia /cristalli,Santuario /cristalli,L'Arena /arena",
    "home: La Forgia and Santuario lead to the crystals, L'Arena to its page",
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
  if (process.env.E2E_SHOTS) await screenshots(page, process.env.E2E_SHOTS, "crystals");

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

  await duel(page, app, garden, { rpc, warp, sendAs, signatures, cardText, gasless });
}

/**
 * The Arena (T14): A and B duel up to the publication. Each has a crystal of its own, forged outside the page and left to
 * accrue twelve hours, so both cover the stake and it moves. C, with no crystal, only watches.
 */
async function duel(
  page: Page,
  app: string,
  garden: Address,
  tools: {
    rpc: (method: string, params?: unknown[]) => Promise<any>;
    warp: (seconds: number) => Promise<void>;
    sendAs: (from: Address, data: Hex, value?: bigint) => Promise<void>;
    signatures: () => Promise<number>;
    cardText: (n: number) => Promise<string>;
    gasless: (expected: number, what: string) => Promise<void>;
  },
): Promise<void> {
  const { rpc, warp, sendAs, signatures, cardText, gasless } = tools;
  const client = createPublicClient({ transport: http(await page.eval<string>("window.__mockWallet.state.rpcUrl")) });
  const read = <T>(functionName: string, args: readonly unknown[] = []) =>
    client.readContract({ address: garden, abi: gardenAbi, functionName, args } as never) as Promise<T>;
  const iso = (seconds: bigint) => new Date(Number(seconds) * 1000).toISOString();
  const as = (who: Address) =>
    page.eval(`localStorage.setItem('e2e.account', '${who}'); window.__mockWallet.setAccount('${who}'); 1`);
  const go = async (label: string, path: string) => {
    await page.eval(`window.__t.click(${JSON.stringify(label)}, document.querySelector('.site-nav'))`);
    await page.until(`the page at ${path}`, `location.pathname === '${path}'`);
  };
  const text = () => page.eval<string>("window.__t.text()");
  const article = (kind: "Sfida" | "Duello", n: number) =>
    page.eval<string | null>(`window.__t.articleText(${JSON.stringify(kind)}, ${n})`);
  const doubleClick = (kind: "Sfida" | "Duello" | undefined, n: number, label: string) =>
    page.eval(`(() => {
      const root = ${kind ? `window.__t.article(${JSON.stringify(kind)}, ${n})` : "document"};
      const b = window.__t.button(${JSON.stringify(label)}, root);
      if (!b || b.disabled) throw new Error("no ${label}");
      b.focus(); b.click(); b.click(); return 1;
    })()`);
  const decrypt = async (n: number) => {
    await page.until(`crystal ${n}`, `window.__t.cardText(${n})?.includes('Decifra')`);
    await page.eval(`window.__t.clickIn(${n}, 'Decifra')`);
    await page.until(`crystal ${n} decrypted`, `window.__t.cardText(${n}).includes('di 10')`);
    return cardText(n);
  };
  const elementOf = (card: string) => /Fuoco|Terra|Acqua/.exec(card)?.[0];
  // RULES.md §7: Fire beats Earth, Earth beats Water, Water beats Fire.
  const beats: Record<string, string> = { Fuoco: "Terra", Terra: "Acqua", Acqua: "Fuoco" };
  const [genesis, seasonLength, closeDelay, timeout] = await Promise.all([
    read<bigint>("GENESIS"),
    read<bigint>("SEASON_LENGTH"),
    read<bigint>("SEASON_CLOSE_DELAY"),
    read<bigint>("LOBBY_TIMEOUT"),
  ]);
  const countsUntil = (season: bigint) => genesis + season * seasonLength + closeDelay;
  const winnerOf = async (duelId: bigint) => {
    const logs = await client.getContractEvents({
      address: garden,
      abi: gardenAbi,
      eventName: "DuelPublished",
      args: { duelId },
      fromBlock: 0n,
      strict: true,
    });
    return logs[0]?.args.winner;
  };

  // 14. Two crystals, one each, with twelve hours of MANA: crystals n. 3 (A's) and n. 4 (B's).
  const forge = encodeFunctionData({ abi: gardenAbi, functionName: "forge" });
  await sendAs(A, forge, 10n ** 16n);
  await sendAs(B, forge, 10n ** 16n);
  await warp(12 * 3600);

  // 15. A reads its crystal, then goes to the Arena through the header.
  await page.load(`${app}/cristalli`);
  const elementA = elementOf(await decrypt(3));
  await go("L'Arena", "/arena");
  check(
    await page.eval("document.activeElement === document.querySelector('main h1')"),
    "the Arena: its title takes the focus",
  );
  check((await page.eval("document.title")) === "L'Arena · Atlantysm", "the Arena: its title in the tab");
  await page.until("the Arena's form", "!!document.querySelector('.open-lobby select')");
  let now = await text();
  check(
    now.includes("da 10 a 100 MANA") && now.includes("dopo 24 ore") && now.includes("meno di 1 ora dopo la fine"),
    "the stake bounds, the lobby timeout and the close delay are read from Garden",
  );
  check(now.includes("Nessuna sfida aperta in questo momento."), "no lobby is open yet");
  const option = await page.eval<string>("document.querySelector('.open-lobby select option')?.textContent ?? ''");
  check(
    elementA !== undefined && option.startsWith(`Cristallo n. 3 · ${elementA} · livello 1 · `),
    "A chooses its crystal by what it decrypted of it",
    option,
  );

  // 16. A stake out of bounds is refused before the wallet; then A opens a lobby with a double click.
  await page.eval("window.__t.fill('.open-lobby input', '5')");
  await page.eval("window.__t.click('Apri la sfida')");
  await page.until(
    "the stake refused",
    "window.__t.text().includes('La posta va da 10 a 100 MANA, in numeri interi.')",
  );
  await gasless(0, "a stake out of bounds");
  await page.eval("window.__t.fill('.open-lobby input', '20')");
  await doubleClick(undefined, 0, "Apri la sfida");
  await page.until(
    "lobby 2",
    "window.__t.text().includes('Sfida n. 2 aperta con il cristallo n. 3 e una posta di 20 MANA') && !!window.__t.article('Sfida', 2)",
  );
  await sleep(1_500);
  await gasless(1, "a double click on Apri la sfida");
  const lobby = await read<{ openedAt: bigint }>("lobbyOf", [2n]);
  const mine = (await article("Sfida", 2)) ?? "";
  check(
    /la tua sfida/i.test(mine) && mine.includes("20 MANA") && mine.includes(elementA!) && !mine.includes("Entra"),
    "A's lobby: its crystal, its stake, and no way in for A",
    mine,
  );
  check(
    (await page.eval("window.__t.article('Sfida', 2).querySelector('time')?.dateTime")) ===
      iso(lobby.openedAt + timeout) && !mine.includes("Annulla la sfida"),
    "A may cancel it only from LOBBY_TIMEOUT after it opened",
  );
  check(
    (await text()).includes("Tutti i tuoi cristalli aspettano già in una sfida."),
    "a waiting crystal cannot open another",
  );
  check(
    await page.eval("document.activeElement?.id === 'apri'"),
    "with its last free crystal gone into the lobby, the focus is on the card's title",
  );

  // 17. B reads its own crystal, and sees A's sealed; it joins with a double click.
  await as(B);
  await page.until("B's Arena", "!!window.__t.article('Sfida', 2) && !!document.querySelector('.open-lobby select')");
  const sealed = (await article("Sfida", 2)) ?? "";
  check(
    sealed.includes("Velato") && !/Fuoco|Terra|Acqua/.test(sealed) && !/la tua sfida/i.test(sealed),
    "B sees A's crystal sealed",
  );
  await go("I tuoi cristalli", "/cristalli");
  const elementB = elementOf(await decrypt(4));
  await go("L'Arena", "/arena");
  await page.until("lobby 2 for B", "!!window.__t.button('Entra nella sfida', window.__t.article('Sfida', 2))");
  await page.eval("window.__t.clickAt('Sfida', 2, 'Entra nella sfida')");
  await page.until("B's choice", "!!window.__t.article('Sfida', 2).querySelector('select')");
  check(
    await page.eval("document.activeElement === window.__t.article('Sfida', 2).querySelector('select')"),
    "the choice of a crystal takes the focus",
  );
  const choice = await page.eval<string>("window.__t.article('Sfida', 2).querySelector('option').textContent");
  check(choice.startsWith(`Cristallo n. 4 · ${elementB} · livello 1`), "B brings its crystal by its element", choice);
  check(((await article("Sfida", 2)) ?? "").includes("mette in palio 20 MANA"), "the join says the stake");
  const signedBefore = await signatures();
  await doubleClick("Sfida", 2, "Combatti");
  await page.until(
    "duel 1",
    "window.__t.text().includes('Duello n. 1 combattuto') && !window.__t.article('Sfida', 2) && !!window.__t.article('Duello', 1)",
  );
  await sleep(1_500);
  await gasless(2, "an open and a double click on Combatti");
  check(await page.eval("document.activeElement?.id === 'duelli'"), "after the join the focus is on the duels' title");
  const season = (await read<{ season: bigint }>("duelOf", [1n])).season;
  const pending = (await article("Duello", 1)) ?? "";
  check(
    new RegExp(`stagione ${season}\\b`, "i").test(pending) &&
      pending.includes("tuo · è entrato") &&
      pending.includes(elementB!) &&
      pending.includes("Velato") &&
      pending.includes("20 MANA") &&
      pending.includes(`Conta per la stagione ${season} se il risultato è pubblicato prima delle`),
    "B's duel: its crystal and A's sealed one, the stake, and its deadline",
    pending,
  );
  check(
    (await page.eval("window.__t.article('Duello', 1).querySelector('time')?.dateTime")) === iso(countsUntil(season)),
    "the deadline is SEASON_CLOSE_DELAY after the season's end (RULES.md §8)",
  );

  // 18. C, who has no crystal, sees the duel among those anyone may publish.
  await as(C);
  await page.until(
    "C's Arena",
    "window.__t.text().includes('I tuoi cristalli non hanno ancora combattuto.') && !!window.__t.article('Duello', 1)",
  );
  now = await text();
  const forC = (await article("Duello", 1)) ?? "";
  check(
    now.includes("I tuoi cristalli non hanno ancora combattuto.") &&
      forC.includes("Pubblica il risultato") &&
      !/Fuoco|Terra|Acqua|tuo/.test(forC),
    "C has no duel of its own, and may publish B's, both crystals sealed",
    { forC, now },
  );

  if (process.env.E2E_SHOTS) await screenshots(page, process.env.E2E_SHOTS, "arena-visitor");

  // 19. B publishes with a double click: no signature, one transaction, the winner by the rules.
  await as(B);
  await page.until("B's duel", "!!window.__t.button('Pubblica il risultato', window.__t.article('Duello', 1))");
  await doubleClick("Duello", 1, "Pubblica il risultato");
  await page.until("the result", "/ha (vinto|perso) il duello/.test(window.__t.articleText('Duello', 1))", 60_000);
  await sleep(1_500);
  await gasless(3, "an open, a join and a double click on Pubblica");
  check((await signatures()) === signedBefore, "joining and publishing ask for no signature");
  const winner = await winnerOf(1n);
  const bWon = winner === 4n;
  check(
    ((await article("Duello", 1)) ?? "").includes(`Il tuo cristallo n. 4 ha ${bWon ? "vinto" : "perso"} il duello.`) &&
      (await text()).includes(`Risultato del duello n. 1 pubblicato: ha vinto il cristallo n. ${winner}.`),
    "the published result is the one on the chain",
  );
  if (elementA !== elementB) {
    check(bWon === (beats[elementB!] === elementA), `${elementB} against ${elementA}: the winner by RULES.md §7`);
  }
  check(
    await page.eval("document.activeElement === window.__t.article('Duello', 1).querySelector('h3')"),
    "after the publication the focus is on the duel's title",
  );
  const score = await read<{ wins: number }>("scoreOf", [season, winner]);
  check(score.wins === 1, "published in time, it counts for its season");

  // 20. B sees the stakes moved in its own balance: both covered 20, so the winner took both.
  await go("I tuoi cristalli", "/cristalli");
  const after = await decrypt(4);
  check(
    after.includes(bWon ? "1 vittoria" : "1 sconfitta") && new RegExp(`MANA\\s*${bWon ? 70 : 30}\\b`).test(after),
    "B's crystal: its record, and the stake moved in its MANA",
    after,
  );

  // 21. A finds the result too, and cancels a lobby once its timeout has passed. A reload first: B's page knew the result
  // from its own receipt, and a fresh page can only find it in the chain's DuelPublished event.
  await as(A);
  await page.load(`${app}/arena`);
  await page.until("A's result", "/ha (vinto|perso) il duello/.test(window.__t.articleText('Duello', 1) ?? '')");
  check(
    ((await article("Duello", 1)) ?? "").includes(`Il tuo cristallo n. 3 ha ${bWon ? "perso" : "vinto"} il duello.`),
    "A reads the result from the chain",
  );
  await page.until("A's form", "!!document.querySelector('.open-lobby select')");
  await page.eval("window.__t.click('Apri la sfida')");
  await page.until("lobby 3", "!!window.__t.article('Sfida', 3)");
  check(!((await article("Sfida", 3)) ?? "").includes("Annulla la sfida"), "a lobby cannot be cancelled at once");
  if (process.env.E2E_SHOTS) await screenshots(page, process.env.E2E_SHOTS, "arena-player");
  await warp(24 * 3600 + 60);
  await page.load(`${app}/arena`);
  await page.until("the cancel", "!!window.__t.button('Annulla la sfida', window.__t.article('Sfida', 3))");
  await page.eval("window.__t.clickAt('Sfida', 3, 'Annulla la sfida')");
  await page.until(
    "lobby 3 cancelled",
    "window.__t.text().includes('Sfida n. 3 annullata') && !window.__t.article('Sfida', 3) && !!document.querySelector('.open-lobby select')",
  );
  await gasless(1, "a cancel");
  check(await page.eval("document.activeElement?.id === 'sfide'"), "after a cancel the focus is on the lobbies' title");

  // 22. A result published after its deadline counts only in the records: a second duel, left until its season is
  // closable.
  await page.eval("window.__t.click('Apri la sfida')");
  await page.until("lobby 4", "!!window.__t.article('Sfida', 4)");
  await as(B);
  await page.until("lobby 4 for B", "!!window.__t.button('Entra nella sfida', window.__t.article('Sfida', 4))");
  await page.eval("window.__t.clickAt('Sfida', 4, 'Entra nella sfida')");
  await page.until("B's second choice", "!!window.__t.button('Combatti', window.__t.article('Sfida', 4))");
  await page.eval("window.__t.clickAt('Sfida', 4, 'Combatti')");
  await page.until("duel 2", "!!window.__t.article('Duello', 2)");
  const late = (await read<{ season: bigint }>("duelOf", [2n])).season;
  const head = await rpc("eth_getBlockByNumber", ["latest", false]);
  await warp(Number(countsUntil(late) - BigInt(head.timestamp)) + 60);
  await page.load(`${app}/arena`);
  await page.until("duel 2 late", "(window.__t.articleText('Duello', 2) ?? '').includes('è scaduto alle')");
  check(
    ((await article("Duello", 2)) ?? "").includes(`Il termine per la stagione ${late} è scaduto alle`) &&
      (await page.eval("window.__t.article('Duello', 2).querySelector('time')?.dateTime")) === iso(countsUntil(late)),
    "past its deadline, the duel says it counts only in the records",
  );
  const records = await read<[number, number]>("recordOf", [4n]);
  await page.eval("window.__t.clickAt('Duello', 2, 'Pubblica il risultato')");
  await page.until("the late result", "/ha (vinto|perso) il duello/.test(window.__t.articleText('Duello', 2))", 60_000);
  const lateWinner = await winnerOf(2n);
  const lateScore = await read<{ wins: number; losses: number }>("scoreOf", [late, lateWinner]);
  const recordsAfter = await read<[number, number]>("recordOf", [4n]);
  check(
    lateScore.wins === 0 && recordsAfter[0] + recordsAfter[1] === records[0] + records[1] + 1,
    "published late, it counts in the records and not for its season",
  );
  await gasless(1, "a late publication");
}

/** The page as it is, at a desktop's width and a phone's, into `folder` as `<name>-desktop.png` and `<name>-mobile.png`. */
async function screenshots(page: Page, folder: string, name: string): Promise<void> {
  for (const [size, width, height, mobile] of [
    ["desktop", 1440, 900, false],
    ["mobile", 390, 844, true],
  ] as const) {
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
    await sleep(400);
    const { contentSize } = await page.send("Page.getLayoutMetrics");
    const shot = await page.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height: Math.ceil(contentSize.height), scale: 1 },
    });
    writeFileSync(join(folder, `${name}-${size}.png`), Buffer.from(shot.data, "base64"));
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
