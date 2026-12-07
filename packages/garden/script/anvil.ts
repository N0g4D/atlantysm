/**
 * Serves Season 0's Garden on a local anvil for the app, so that its pages can be tried without Sepolia:
 *
 *     pnpm --filter garden anvil
 *     pnpm --filter app dev --mode anvil
 *
 * It starts anvil on port 8545 (`ANVIL_PORT` to change it), puts Zama's cleartext FHEVM stack on it, and deploys
 * Garden with the deployment script's `run()`: Season 0's parameters, as on Sepolia. Then it writes what the app needs
 * into `packages/app/.env.anvil.local`, which Vite reads in its `anvil` mode only, and which git ignores. It runs until
 * it is stopped, and then takes the node and the file away.
 *
 * Season 0 accrues 100 MANA a day, so a crystal needs time to rise. Type a number of hours and press Enter to move the
 * chain forward by that much.
 *
 * The stack keeps every value in the clear, and its relayer reads them from the chain, so this shows that the app and
 * Garden agree, not that the real coprocessors and KMS answer it: that is for Sepolia (SEASON0.md §5, "Mocks are not
 * production"). No key of anyone's is involved: Forge signs with anvil's unlocked account, and a wallet that plays
 * here needs one of anvil's published test accounts.
 */
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import {
  CLEARTEXT_DECRYPTION_ADDRESS,
  CLEARTEXT_GATEWAY_CHAIN_ID,
  CLEARTEXT_INPUT_VERIFICATION_ADDRESS,
} from "@fhevm/host-contracts-cleartext";
import { createTestClient, http, publicActions } from "viem";
import { anvil } from "viem/chains";
import { deployGarden, portTaken, startLocalNode } from "./lib/anvil.ts";
import { PACKAGE_ROOT } from "./lib/chain.ts";
import { latestDeployment } from "./lib/garden.ts";

const port = Number(process.env.ANVIL_PORT ?? 8545);
// The app's end-to-end test (packages/app/scripts/e2e.ts) runs a node of its own, and has its settings written
// elsewhere, so that it never touches those of a node a developer is running.
const envFile = process.env.ANVIL_ENV_FILE ?? resolve(PACKAGE_ROOT, "../app/.env.anvil.local");

async function main(): Promise<void> {
  if (await portTaken(port)) {
    throw new Error(`Something already listens on port ${port}. Stop it, or set ANVIL_PORT to another port.`);
  }
  const node = await startLocalNode(port);
  const stop = (code: number) => {
    rmSync(envFile, { force: true });
    node.process.kill();
    process.exit(code);
  };
  process.once("SIGINT", () => stop(0));
  process.once("SIGTERM", () => stop(0));
  // A node that stops on its own takes its Garden with it: the app's settings would point at nothing.
  node.process.once("exit", () => {
    console.error("anvil stopped.");
    stop(1);
  });

  const garden = (() => {
    try {
      deployGarden(node, "run");
      const deployment = latestDeployment(anvil.id, "run");
      if (!deployment) throw new Error("Forge recorded no deployment of Garden");
      return deployment;
    } catch (error) {
      node.process.kill();
      throw error;
    }
  })();

  // The SDK's preset for a local node carries the gateway settings of an older stack; this protocol generation's
  // cleartext stack signs for the ones its package exports (script/lib/chain.ts). The app takes them from here, since
  // it does not depend on that package.
  // Written aside and moved into place, so that a script waiting for the file never reads it half written.
  writeFileSync(
    `${envFile}.part`,
    [
      "# Written by `pnpm --filter garden anvil`, and removed when it stops. Vite reads it in the `anvil` mode only:",
      "#   pnpm --filter app dev --mode anvil",
      `VITE_GARDEN_ADDRESS=${garden.address}`,
      `VITE_LOCAL_RPC_URL=${node.rpcUrl}`,
      `VITE_LOCAL_GATEWAY_CHAIN_ID=${CLEARTEXT_GATEWAY_CHAIN_ID}`,
      `VITE_LOCAL_DECRYPTION_ADDRESS=${CLEARTEXT_DECRYPTION_ADDRESS}`,
      `VITE_LOCAL_INPUT_VERIFICATION_ADDRESS=${CLEARTEXT_INPUT_VERIFICATION_ADDRESS}`,
      "",
    ].join("\n"),
  );
  renameSync(`${envFile}.part`, envFile);

  console.log(`\nSeason 0's Garden at ${garden.address}, on ${node.rpcUrl} (chain ${anvil.id}).`);
  console.log(`The app's settings are in ${envFile}. Start the app with:\n\n  pnpm --filter app dev --mode anvil\n`);
  console.log(`A wallet plays with one of anvil's test accounts, on chain ${anvil.id} at ${node.rpcUrl}.`);
  console.log("Type a number of hours and press Enter to move the chain forward. Ctrl-C stops the node.\n");

  // Without a terminal, as when another script starts this one, there is nothing to read, and the node runs until it is
  // stopped. A script moves time itself, with anvil's `evm_increaseTime`.
  if (!process.stdin.isTTY) return;
  const chain = createTestClient({ mode: "anvil", transport: http(node.rpcUrl) }).extend(publicActions);
  const input = createInterface({ input: process.stdin });
  input.on("line", (line) => {
    const hours = Number(line.trim());
    if (!Number.isFinite(hours) || hours <= 0) {
      console.log("A number of hours, such as 12 or 0.5.");
      return;
    }
    void (async () => {
      await chain.increaseTime({ seconds: Math.round(hours * 3600) });
      await chain.mine({ blocks: 1 });
      const { timestamp } = await chain.getBlock({ blockTag: "latest" });
      console.log(`The chain is now at ${new Date(Number(timestamp) * 1000).toISOString()}.`);
    })().catch((error: unknown) => console.error(error instanceof Error ? error.message : error));
  });
  // Ctrl-D ends the input, and the node with it.
  input.on("close", () => stop(0));
}

main().catch((error: unknown) => {
  rmSync(envFile, { force: true });
  console.error(`\n${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exit(1);
});
