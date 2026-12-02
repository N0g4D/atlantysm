/**
 * Plays the scripted round on a local anvil, start to finish: the test of `script/Deploy.s.sol` and `script/round.ts`.
 *
 *     pnpm --filter garden round:local
 *
 * It starts its own node on a free port, puts Zama's cleartext FHEVM stack on it, deploys the round's Garden with the
 * deployment script, and plays the round with the same code that runs on Sepolia. It plays it three times, each on a
 * Garden of its own: as it goes when nothing is late, and the two ways time can get in its way on Sepolia.
 *
 * The stack keeps every value in the clear, so this shows that the scripts and Garden agree with the rules, not that
 * the real coprocessors and KMS compute them: that is what the round on Sepolia is for (SEASON0.md §5, "Mocks are
 * not production").
 *
 * No key of anyone's is involved. The stack's own script signs as the stack's deployer, with a key its package derives
 * from a published test mnemonic. Anvil signs for its unlocked account, and the round makes its two players itself.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicClient, createWalletClient, http, type Address } from "viem";
import { connect, PACKAGE_ROOT, sleep, waitUntil, type Connection } from "./lib/chain.ts";
import { gardenAbi, latestDeployment, readParams, type Params } from "./lib/garden.ts";
import { loadState, type RoundState } from "./lib/state.ts";
import { playRound } from "./round.ts";

/** One way the round can go: where the chain is moved to after a step, and what the round must then have done. */
interface Scenario {
  name: string;
  /** The step after which time passes, and the moment the chain is moved to. */
  jump?: { after: string; to: (params: Params) => bigint };
  expect: (state: RoundState) => void;
}

const scenarios: Scenario[] = [
  {
    name: "the round, with nothing late",
    expect(state) {
      expect(!state.steps["carry-1"], "no season to carry over");
      expect(notes(state, "close").includes("took 25 of the 50 MANA"), "the winner took half the centre");
      expect(warnings(state) === 0, "no warning");
    },
  },
  {
    // The rise is paid into season 1 and the duel is fought in season 2, whose centre would be empty at its close.
    name: "the season ends between the rise and the duel",
    jump: { after: "attune", to: (params) => params.genesis + params.seasonLength },
    expect(state) {
      expect(state.season === 2n, "the duel was fought in season 2");
      expect(state.steps["carry-1"]?.done === true, "season 1 was closed to carry its centre over");
      expect(notes(state, "close").includes("took 25 of the 50 MANA"), "the winner took half the centre");
      expect(warnings(state) === 0, "no warning");
    },
  },
  {
    // RULES.md §8: a result published once its season can be closed counts only in the records.
    name: "the result is published too late to count for its season",
    jump: { after: "join", to: (params) => params.genesis + params.seasonLength + params.seasonCloseDelay },
    expect(state) {
      expect(notes(state, "publish").includes("WARNING: the result was published after season 1"), "the late result");
      expect(notes(state, "close").includes("paid no prize, because no crystal was ranked"), "the close paid nothing");
      expect(warnings(state) === 2, "two warnings");
    },
  },
];

function expect(condition: boolean, what: string): asserts condition {
  if (!condition) throw new Error(`The round did not go as this scenario expects: ${what}`);
}

function notes(state: RoundState, step: string): string {
  return (state.steps[step]?.notes ?? []).join("\n");
}

function warnings(state: RoundState): number {
  return Object.values(state.steps)
    .flatMap((step) => step.notes)
    .filter((note) => note.startsWith("WARNING")).length;
}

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

async function play(connection: Connection, scenario: Scenario, deployer: Address, work: string): Promise<void> {
  console.log(`\n=== ${scenario.name} ===`);
  // As on Sepolia (SEASON0.md §6), Forge takes the deployment's gas from the node, not from its own simulation.
  forgeScript(
    connection.rpcUrl,
    "script/Deploy.s.sol",
    "--sig",
    "round()",
    "--unlocked",
    "--sender",
    deployer,
    "--skip-simulation",
  );
  const garden = latestDeployment(connection.chain.id, "round");
  if (!garden) throw new Error("Forge recorded no deployment of Garden");
  const params = await readParams(connection, garden.address, gardenAbi());

  const statePath = join(work, `${garden.address}.json`);
  const recordPath = join(work, `${garden.address}.md`);
  const { jump } = scenario;
  await playRound({
    rpcUrl: connection.rpcUrl,
    garden: garden.address,
    refundTo: deployer,
    statePath,
    recordPath,
    afterStep: async (key) => {
      if (key === jump?.after) await waitUntil(connection, jump.to(params), "");
    },
  });
  scenario.expect(loadState(statePath, connection.chain.id, garden.address));
  // One record is enough to see what the round writes.
  if (scenario === scenarios[0]) console.log(`\n${readFileSync(recordPath, "utf8")}`);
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
    const connection = await connect(rpcUrl);
    for (const scenario of scenarios) await play(connection, scenario, deployer, work);
    console.log(`\nAll ${scenarios.length} rounds went as expected.`);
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
