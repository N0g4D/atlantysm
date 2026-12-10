import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { createPublicClient, createWalletClient, http, type Address } from "viem";
import { PACKAGE_ROOT, sleep } from "./chain.ts";

/**
 * A local anvil that holds Zama's cleartext FHEVM stack: the round's test (`script/local.ts`) plays on one, and the app
 * is tried on one (`script/anvil.ts`).
 */
export interface LocalNode {
  rpcUrl: string;
  process: ChildProcess;
  /** Anvil's first account, unlocked on the node: Forge asks the node to sign, and holds no key. */
  deployer: Address;
}

/** A port nothing listens on, so that a node someone already runs on 8545 is left alone. */
export function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        address && typeof address === "object" ? resolvePort(address.port) : reject(new Error("no port")),
      );
    });
  });
}

/** Whether something already listens on `port`. */
export function portTaken(port: number): Promise<boolean> {
  return new Promise((answer) => {
    const server = createServer();
    server.once("error", () => answer(true));
    server.listen(port, "127.0.0.1", () => server.close(() => answer(false)));
  });
}

/** Runs a Forge script against the node and shows its output only if it fails. */
export function forgeScript(rpcUrl: string, script: string, ...flags: string[]): void {
  // The stack's script takes its deployer's key from this variable when it is set, and a key set for something else
  // is not the stack's deployer.
  const env = { ...process.env };
  delete env.DEPLOYER_PRIVATE_KEY;
  const run = spawnSync("forge", ["script", script, "--rpc-url", rpcUrl, "--broadcast", ...flags], {
    cwd: PACKAGE_ROOT,
    encoding: "utf8",
    timeout: 5 * 60_000,
    env,
  });
  if (run.status !== 0) {
    console.error(run.stdout, run.stderr);
    throw new Error(`forge script ${script} failed${run.error ? `: ${run.error.message}` : ""}`);
  }
}

/**
 * Starts anvil on `port` and puts the cleartext stack on it, at the addresses `ZamaEthereumConfig` gives chain 31337.
 * The caller kills the process when it is done.
 */
export async function startLocalNode(port: number): Promise<LocalNode> {
  const rpcUrl = `http://127.0.0.1:${port}`;
  const node = spawn("anvil", ["--port", String(port), "--silent"], { stdio: "ignore" });
  node.once("error", (error) => console.error(`anvil did not start: ${error.message}`));
  try {
    const client = createPublicClient({ transport: http(rpcUrl) });
    for (let attempt = 0; ; attempt++) {
      try {
        await client.getChainId();
        break;
      } catch (error) {
        if (attempt >= 50) throw new Error(`No anvil answers at ${rpcUrl}. Is Foundry installed?`, { cause: error });
        await sleep(200);
      }
    }

    console.log(`anvil at ${rpcUrl}: deploying the cleartext FHEVM stack`);
    // One transaction at a time. Sent all at once, the stack's 26 transactions are left waiting in anvil's pool
    // behind the first two, and Forge waits for them for ever.
    forgeScript(rpcUrl, "script/LocalStack.s.sol", "--slow");

    const [deployer] = await createWalletClient({ transport: http(rpcUrl) }).getAddresses();
    if (!deployer) throw new Error("anvil has no account");
    return { rpcUrl, process: node, deployer };
  } catch (error) {
    node.kill();
    throw error;
  }
}

/**
 * Deploys a Garden with the deployment script, as on Sepolia: `run()` for Season 0, `round()` for the round's. Forge
 * takes the deployment's gas from the node, not from its own simulation (SEASON0.md §6).
 */
export function deployGarden(node: LocalNode, entry: "run" | "round"): void {
  forgeScript(
    node.rpcUrl,
    "script/Deploy.s.sol",
    "--sig",
    `${entry}()`,
    "--unlocked",
    "--sender",
    node.deployer,
    "--skip-simulation",
  );
}
