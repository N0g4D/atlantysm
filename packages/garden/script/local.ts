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
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deployGarden, freePort, startLocalNode, type LocalNode } from "./lib/anvil.ts";
import { connect, waitUntil, type Connection } from "./lib/chain.ts";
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

async function play(connection: Connection, scenario: Scenario, node: LocalNode, work: string): Promise<void> {
  console.log(`\n=== ${scenario.name} ===`);
  deployGarden(node, "round");
  const garden = latestDeployment(connection.chain.id, "round");
  if (!garden) throw new Error("Forge recorded no deployment of Garden");
  const params = await readParams(connection, garden.address, gardenAbi());

  const statePath = join(work, `${garden.address}.json`);
  const recordPath = join(work, `${garden.address}.md`);
  const { jump } = scenario;
  await playRound({
    rpcUrl: connection.rpcUrl,
    garden: garden.address,
    refundTo: node.deployer,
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
  const work = mkdtempSync(join(tmpdir(), "atlantysm-round-"));
  const node = await startLocalNode(await freePort());
  try {
    const connection = await connect(node.rpcUrl);
    for (const scenario of scenarios) await play(connection, scenario, node, work);
    console.log(`\nAll ${scenarios.length} rounds went as expected.`);
  } finally {
    node.process.kill();
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(`\n${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    process.exit(1);
  },
);
