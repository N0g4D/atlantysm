/**
 * Plays the scripted round on a local anvil, start to finish: the test of `script/Deploy.s.sol` and `script/round.ts`.
 *
 *     pnpm --filter garden round:local
 *
 * It starts its own node on a free port, puts Zama's cleartext FHEVM stack on it, deploys the round's Garden with the
 * deployment script, and plays the round with the same code that runs on Sepolia. The stack keeps every value in the
 * clear, so this shows that the scripts and Garden agree with the rules, not that the real coprocessors and KMS
 * compute them: that is what the round on Sepolia is for (SEASON0.md §5, "Mocks are not production").
 *
 * No key is involved. Anvil signs for its own unlocked accounts, and the round makes its two players itself.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicClient, createWalletClient, http } from "viem";
import { PACKAGE_ROOT, sleep } from "./lib/chain.ts";
import { latestDeployment } from "./lib/garden.ts";
import { playRound } from "./round.ts";

/** A port nothing listens on, so that a node someone already runs on 8545 is left alone. */
function freePort(): Promise<number> {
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

/** Runs a Forge script against the node and shows its output only if it fails. */
function forgeScript(rpcUrl: string, script: string, ...flags: string[]): void {
  const run = spawnSync("forge", ["script", script, "--rpc-url", rpcUrl, "--broadcast", ...flags], {
    cwd: PACKAGE_ROOT,
    encoding: "utf8",
    timeout: 5 * 60_000,
  });
  if (run.status !== 0) {
    console.error(run.stdout, run.stderr);
    throw new Error(`forge script ${script} failed${run.error ? `: ${run.error.message}` : ""}`);
  }
}

async function main(): Promise<void> {
  const port = await freePort();
  const rpcUrl = `http://127.0.0.1:${port}`;
  const work = mkdtempSync(join(tmpdir(), "atlantysm-round-"));
  let node: ChildProcess | undefined;
  try {
    node = spawn("anvil", ["--port", String(port), "--silent"], { stdio: "ignore" });
    node.once("error", (error) => console.error(`anvil did not start: ${error.message}`));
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

    // Anvil's first account, unlocked on the node: Forge asks the node to sign, and holds no key.
    const [deployer] = await createWalletClient({ transport: http(rpcUrl) }).getAddresses();
    if (!deployer) throw new Error("anvil has no account");
    console.log("deploying the round's Garden with script/Deploy.s.sol");
    forgeScript(rpcUrl, "script/Deploy.s.sol", "--sig", "round()", "--unlocked", "--sender", deployer);
    const garden = latestDeployment(await client.getChainId(), "round");
    if (!garden) throw new Error("Forge recorded no deployment of Garden");

    const recordPath = join(work, "record.md");
    await playRound({
      rpcUrl,
      garden: garden.address,
      refundTo: deployer,
      statePath: join(work, "state.json"),
      recordPath,
    });
    console.log(`\n${readFileSync(recordPath, "utf8")}`);
  } finally {
    node?.kill();
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(`\n${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    process.exit(1);
  },
);
