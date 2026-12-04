/**
 * The scripted round of TASKS.md, T09: two crystals, an attunement, a lobby cancelled and one fought, the duel's
 * publication, a transfer, a season closed and both crystals shattered. It runs on Sepolia against Zama's protocol,
 * where every value it checks was computed by the real coprocessors and decrypted by the real KMS, and on a local
 * anvil with the cleartext stack (`script/local.ts`), where the same script is tested.
 *
 *     SEPOLIA_RPC_URL=<url> ROUND_REFUND_TO=<your address> pnpm --filter garden round
 *
 * It plays with two accounts it makes itself and asks to be sent the ETH it needs, so no key of yours ever enters
 * this process. What is left goes back to ROUND_REFUND_TO at the end. Its state is saved after every step under
 * `.round/`: run it again and it goes on from where it stopped.
 *
 * After every transaction it checks what the rules say must have happened: by decrypting as the owner, by reading
 * the ACL for who may decrypt what, and by asking Garden to do what it must refuse.
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { formatEther, isAddress, parseEther, type Address, type Hex } from "viem";
import { chainTime, connect, formatDuration, PACKAGE_ROOT, waitUntil, type Connection } from "./lib/chain.ts";
import { decrypt, decryptOutcome, encryptChoice, refusal } from "./lib/fhe.ts";
import { latestDeployment, readParams } from "./lib/garden.ts";
import { assertHostsUsable, readHosts, TEST_STACK_VERSIONS, versionDifferences, type HostName } from "./lib/hosts.ts";
import { writeRecord } from "./lib/record.ts";
import { check, Session, type Player } from "./lib/session.ts";
import { loadState, lockState, type CrystalFacts, type RoundState } from "./lib/state.ts";

export interface RoundOptions {
  rpcUrl: string;
  /** The Garden to play on. By default the latest one `script/Deploy.s.sol` deployed with `round()`. */
  garden?: Address;
  /** Where what the round's accounts still hold goes at the end. */
  refundTo: Address;
  /** Where the state is kept. By default `.round/<chain id>-<garden>.json` in this package. */
  statePath?: string;
  /** Where the record is written. By default `docs/season0-deployment.md`. */
  recordPath?: string;
  /** Called after each step, with its key. `script/local.ts` moves its chain here, as time would on Sepolia. */
  afterStep?: (key: string) => Promise<void>;
}

/** A round on a Garden with longer seasons would wait for days, and would play in the real game. */
const LONGEST_SEASON = 2n * 60n * 60n;
/** Gas for the whole round, with room to spare: on Sepolia it takes about 13.5 million (SEASON0.md §6). */
const GAS_BUDGET = 20_000_000n;
/** Kept for gas whatever the fees are when the round starts, in case they rise while it runs. */
const LEAST_FOR_GAS = parseEther("0.005");

/** As Garden numbers them (SEASON0.md §2.1). */
const ELEMENTS = ["Fire", "Earth", "Water"] as const;
const LOBBY_STATUS = ["None", "Open", "Cancelled", "Fought"] as const;

interface CrystalView {
  owner: Address;
  element: Hex;
  level: Hex;
  mana: Hex;
  lastAccrual: bigint;
  pendingMana: bigint;
  openLobby: bigint;
  wins: number;
  losses: number;
}

interface LobbyView {
  crystal: bigint;
  stake: bigint;
  openedAt: bigint;
  status: number;
  creatorPaid: Hex;
}

interface DuelView {
  creatorCrystal: bigint;
  challengerCrystal: bigint;
  season: bigint;
  stake: bigint;
  published: boolean;
  creatorWins: Hex;
}

/** RULES.md §7, as written there: Water beats Fire, Fire beats Earth, Earth beats Water. */
function beats(x: bigint, y: bigint): boolean {
  const [fire, earth, water] = [0n, 1n, 2n];
  return (x === water && y === fire) || (x === fire && y === earth) || (x === earth && y === water);
}

/** Whether the creator's crystal wins, by the rules: undefined when only the coin decides. */
function outcomeByTheRules(creator: CrystalFacts, challenger: CrystalFacts): boolean | undefined {
  if (creator.element !== challenger.element) return beats(creator.element, challenger.element);
  if (creator.level !== challenger.level) return creator.level > challenger.level;
  return undefined;
}

function elementName(element: bigint): string {
  const name = ELEMENTS[Number(element)];
  if (!name) throw new Error(`Element ${element} is none of the three (RULES.md §4).`);
  return name;
}

/** The round itself: what is played, in order, and what each step is checked to have done. */
class Round extends Session {
  constructor(
    connection: Connection,
    garden: Address,
    state: RoundState,
    statePath: string,
    private readonly options: RoundOptions,
  ) {
    super(connection, garden, state, statePath, options.refundTo, options.afterStep);
  }

  async play(): Promise<void> {
    const { connection, state } = this;
    try {
      const params = await readParams(connection, this.garden, this.abi);
      check(
        params.seasonLength <= LONGEST_SEASON,
        `this Garden's seasons last ${formatDuration(params.seasonLength)}: the round is for the short-season ` +
          "deployment (`--sig 'round()'`), not for Season 0",
      );
      state.params = params;
      state.stake ??= params.minStake;
      state.startedAt ??= await chainTime(connection);
      if (state.extra === undefined) {
        const held = await connection.publicClient.getBalance({ address: this.garden });
        state.extra = held - params.charge * (await this.read<bigint>("totalSupply"));
        check(state.extra >= 0n, "Garden holds the charge of every live crystal");
      }
      this.save();

      console.log(`Garden ${this.garden} on ${connection.network} (chain ${connection.chain.id})`);
      console.log(`Alice ${this.alice.account.address}, Bob ${this.bob.account.address}`);
      const now = await chainTime(connection);
      const closable = this.seasonEnd(state.season ?? this.seasonAt(now)) + params.seasonCloseDelay;
      if (closable > now) {
        console.log(`The round ends when its season can be closed, in about ${formatDuration(closable - now)}.`);
      }

      await this.checkHosts();
      if (!state.steps["forge-a"]) {
        // One request for the whole round, so that it is funded once: both charges, which come back when the
        // crystals are shattered, and gas at twice today's fees.
        const forGas = 2n * (await this.gasMoney(GAS_BUDGET));
        await this.ensureFunded(this.alice, 2n * params.charge + (forGas > LEAST_FOR_GAS ? forGas : LEAST_FOR_GAS));
      }

      await this.forge("forge-a", "a", this.alice, this.bob);
      await this.forge("forge-b", "b", this.bob, this.alice);
      await this.attune();
      await this.openLobby("open-1", "A lobby, to be cancelled");
      await this.cancelLobby();
      await this.openLobby("open-2", "A lobby, to be fought");
      await this.join();
      await this.publish();
      await this.carryOver();
      await this.transfer();
      await this.closeSeason();
      await this.shatter("shatter-a", "a");
      await this.shatter("shatter-b", "b");
      await this.refund();

      state.finishedAt ??= await chainTime(connection);
      this.save();
      const record = await writeRecord(connection, state, this.options.recordPath);
      console.log(`\nThe round is complete. Record written to ${record}`);
    } finally {
      this.terminate();
    }
  }

  // -- Steps ---------------------------------------------------------------------------------------------------

  /** SEASON0.md §6: what the tests cannot show about the chain the round runs on. */
  private async checkHosts(): Promise<void> {
    await this.step("hosts", "Zama's host contracts", async (step) => {
      const hosts = await readHosts(this.connection, this.garden);
      for (const warning of assertHostsUsable(hosts)) this.note(step, `WARNING: ${warning}`);
      // The record sets these out in a table of their own.
      for (const name of Object.keys(hosts.contracts) as HostName[]) {
        console.log(`  ${hosts.contracts[name].version} at ${hosts.contracts[name].address}`);
      }
      console.log(
        `  HCU caps: ${hosts.hcuPerTxCap} per transaction, ${hosts.hcuDepthCap} deep, ${hosts.hcuPerBlockCap} per block` +
          `; Garden ${hosts.gardenWhitelisted ? "is" : "is not"} exempt from the cap per block`,
      );
      this.note(step, "The ACL is not paused, and the HCU caps are the ones SEASON0.md §2.3 counts on");
      const differences = versionDifferences(hosts);
      if (this.connection.network === "local") {
        // The local stack is the generation SEASON0.md §2.6 was measured on. If it reports anything else, the
        // versions written down in `hosts.ts` are out of date.
        check(
          differences.length === 0,
          `the local stack is the test stack's generation, not ${differences.join(", ")}`,
        );
      } else if (differences.length > 0) {
        this.note(step, `Not the versions SEASON0.md §2.6 was measured on: ${differences.join(", ")}`);
      } else {
        this.note(
          step,
          `The host contracts report the versions of the test stack (${Object.values(TEST_STACK_VERSIONS).join(", ")})`,
        );
      }
      this.state.hosts = hosts;
    });
  }

  /** RULES.md §4: a crystal is born at level 1 with no MANA and one of three elements, and only its owner reads it. */
  private async forge(key: string, which: "a" | "b", owner: Player, other: Player): Promise<void> {
    await this.step(key, `${owner.name} forges a crystal`, async (step) => {
      const receipt = await this.send(step, owner, "forge", [], this.params.charge);
      const id = this.event<{ tokenId: bigint; owner: Address }>(receipt, "Forged").tokenId;
      const crystal = await this.crystal(id);
      check(crystal.owner === owner.account.address, `crystal ${id} belongs to ${owner.name}`);

      const [element, level, mana] = await decrypt(this.connection, owner.sdk, this.garden, [
        crystal.element,
        crystal.level,
        crystal.mana,
      ]);
      check(element !== undefined && level !== undefined && mana !== undefined, "three values came back");
      check(level === 1n && mana === 0n, `crystal ${id} is born at level 1 with no MANA, not at ${level} with ${mana}`);
      this.note(step, `Crystal ${id}: ${elementName(element)}, level 1, 0 MANA, as its owner decrypts it`);

      for (const [name, handle] of Object.entries({
        element: crystal.element,
        level: crystal.level,
        MANA: crystal.mana,
      })) {
        check(await this.allowed(handle, this.garden), `Garden may compute on its ${name}`);
        check(await this.allowed(handle, owner.account.address), `${owner.name} may read its ${name}`);
        check(!(await this.allowed(handle, other.account.address)), `${other.name} may not read its ${name}`);
        check(!(await this.isPublic(handle)), `its ${name} is not public`);
      }
      this.note(
        step,
        `The ACL grants its three handles to Garden and ${owner.name}, not to ${other.name}, and none is public`,
      );

      this.state.crystals[which] = { id, forgedAt: crystal.lastAccrual, element, level, moved: 0n };
    });
  }

  /** RULES.md §6: a rise that the crystal's MANA covers costs LEVEL_COST × level² and takes it one level up. */
  private async attune(): Promise<void> {
    await this.step("attune", "Alice attunes her crystal with an encrypted rise", async (step) => {
      const facts = this.facts("a");
      const { params } = this;
      const cost = params.levelCost * facts.level * facts.level;

      // The attunement pays into the centre of the season in progress, and the duel must be fought in that same
      // season for its close to pay the prize out. Start where there is time for both.
      const now = await chainTime(this.connection);
      const season = this.seasonAt(now);
      const needed = params.lobbyTimeout + (this.connection.network === "sepolia" ? 10n * 60n : 60n);
      if (!step.sent && this.seasonEnd(season) - now < needed) {
        await waitUntil(this.connection, this.seasonEnd(season), "for the next season, to fit the duel in one");
      }
      // Enough MANA for the rise and then for the stake, twice: one lobby is cancelled and one is fought.
      if (!step.sent) await this.waitForMana("a", cost + 2n * this.stake);

      let input = this.kept<{ choice: Hex; proof: Hex }>(step);
      if (!input) {
        input = await encryptChoice(this.alice.sdk, this.garden, this.alice.account.address, true);
        this.keep(step, input);
      }
      const receipt = await this.send(step, this.alice, "attune", [facts.id, input.choice, input.proof]);
      this.event<{ tokenId: bigint }>(receipt, "Attuned");

      facts.level += 1n;
      facts.moved -= cost;
      const paidIn = this.seasonAt(await this.blockTime(receipt));
      this.state.pots[paidIn.toString()] = (this.state.pots[paidIn.toString()] ?? 0n) + cost;
      const { level, mana } = await this.verifyCrystal("a", this.alice);
      this.note(
        step,
        `Crystal ${facts.id} rose to level ${level} and paid ${cost} MANA into the centre of season ${paidIn}: ${mana} MANA left`,
      );

      check(
        (await this.refused(this.alice, "attune", [facts.id, input.choice, input.proof])) === "ChoiceReused",
        "the same encrypted choice is refused a second time",
      );
      this.note(step, "Garden refuses the same encrypted choice a second time (ChoiceReused)");
      const pot = await this.read<Hex>("potOf", [paidIn]);
      check(await this.allowed(pot, this.garden), "Garden may compute on the centre");
      for (const player of [this.alice, this.bob]) {
        check(!(await this.allowed(pot, player.account.address)), `${player.name} may not read the centre`);
      }
      check(!(await this.isPublic(pot)), "the centre is not public");
      this.note(step, "The ACL grants the centre's total to Garden and to neither player, and it is not public");
    });
  }

  /** RULES.md §7: the creator puts up the stake when it opens the lobby, and its crystal waits there. */
  private async openLobby(key: string, title: string): Promise<void> {
    await this.step(key, title, async (step) => {
      const facts = this.facts("a");
      const receipt = await this.send(step, this.alice, "openLobby", [facts.id, this.stake]);
      const lobby = this.event<{ lobbyId: bigint }>(receipt, "LobbyOpened").lobbyId;
      if (key === "open-1") this.state.firstLobby = lobby;
      else this.state.lobby = lobby;

      facts.moved -= this.stake;
      const { mana } = await this.verifyCrystal("a", this.alice);
      const view = await this.read<LobbyView>("lobbyOf", [lobby]);
      check(
        LOBBY_STATUS[view.status] === "Open" && view.crystal === facts.id,
        `lobby ${lobby} is open with crystal ${facts.id}`,
      );
      this.note(
        step,
        `Lobby ${lobby} with a stake of ${this.stake} MANA: crystal ${facts.id} put it up and holds ${mana}`,
      );

      check(
        !(await this.allowed(view.creatorPaid, this.alice.account.address)),
        "Alice is not granted whether she paid",
      );
      check(
        (await this.refused(this.alice, "transferFrom", [
          this.alice.account.address,
          this.bob.account.address,
          facts.id,
        ])) === "CrystalWaiting",
        "a waiting crystal cannot be transferred",
      );
      this.note(step, "Garden refuses to transfer the waiting crystal (CrystalWaiting)");
    });
  }

  /** RULES.md §7: the creator can cancel a lobby nobody has joined once its timeout has passed, and takes its stake back. */
  private async cancelLobby(): Promise<void> {
    await this.step("cancel", "Alice cancels the first lobby", async (step) => {
      const facts = this.facts("a");
      const lobby = this.state.firstLobby;
      check(lobby !== undefined, "the first lobby was opened");
      const opened = (await this.read<LobbyView>("lobbyOf", [lobby])).openedAt;
      if (!step.sent) {
        if ((await chainTime(this.connection)) < opened + this.params.lobbyTimeout) {
          check(
            (await this.refused(this.alice, "cancelLobby", [lobby])) === "TooEarlyToCancel",
            "a lobby cannot be cancelled before its timeout",
          );
          this.keep(step, { refusedEarly: true });
        }
        await waitUntil(this.connection, opened + this.params.lobbyTimeout, "for the lobby's timeout");
      }
      const receipt = await this.send(step, this.alice, "cancelLobby", [lobby]);
      this.event<{ lobbyId: bigint }>(receipt, "LobbyCancelled");
      if (this.kept<{ refusedEarly?: boolean }>(step)?.refusedEarly) {
        this.note(step, "Garden refused to cancel it before the timeout (TooEarlyToCancel)");
      }

      facts.moved += this.stake;
      const { mana } = await this.verifyCrystal("a", this.alice);
      const view = await this.read<LobbyView>("lobbyOf", [lobby]);
      check(LOBBY_STATUS[view.status] === "Cancelled", `lobby ${lobby} is cancelled`);
      check((await this.crystal(facts.id)).openLobby === 0n, `crystal ${facts.id} is free again`);
      this.note(
        step,
        `Lobby ${lobby} cancelled: crystal ${facts.id} took its ${this.stake} MANA back and holds ${mana}`,
      );
    });
  }

  /** RULES.md §7: the duel is fought the moment the challenger joins, and only its outcome will ever be public. */
  private async join(): Promise<void> {
    await this.step("join", "Bob joins the lobby and the duel is fought", async (step) => {
      const [a, b] = [this.facts("a"), this.facts("b")];
      const lobby = this.state.lobby;
      check(lobby !== undefined, "the lobby to fight in was opened");
      // The challenger must cover the stake too, or no MANA moves.
      if (!step.sent) await this.waitForMana("b", this.stake);

      const receipt = await this.send(step, this.bob, "joinLobby", [lobby, b.id]);
      const fought = this.event<{ duelId: bigint; season: bigint }>(receipt, "DuelFought");
      this.state.duel = fought.duelId;
      this.state.season = fought.season;

      const duel = await this.read<DuelView>("duelOf", [fought.duelId]);
      check(duel.creatorCrystal === a.id && duel.challengerCrystal === b.id, "the duel is between the two crystals");
      check(!duel.published, "the duel is not published yet");
      check(
        LOBBY_STATUS[(await this.read<LobbyView>("lobbyOf", [lobby])).status] === "Fought",
        `lobby ${lobby} is fought`,
      );
      check(await this.isPublic(duel.creatorWins), "the outcome is publicly decryptable");
      this.note(
        step,
        `Duel ${fought.duelId} of season ${fought.season}: crystal ${a.id} against crystal ${b.id}, for ${duel.stake} MANA`,
      );

      // Nothing else the duel made is public: not the balances, not whether the creator had paid.
      const [mine, theirs] = [await this.crystal(a.id), await this.crystal(b.id)];
      const paid = (await this.read<LobbyView>("lobbyOf", [lobby])).creatorPaid;
      for (const handle of [mine.mana, theirs.mana, paid]) {
        check(!(await this.isPublic(handle)), "only the outcome is public");
      }
      check(!(await this.allowed(mine.mana, this.bob.account.address)), "Bob may not read Alice's balance");
      check(!(await this.allowed(theirs.mana, this.alice.account.address)), "Alice may not read Bob's balance");
      this.note(
        step,
        "The ACL makes the outcome public and nothing else, and neither player may read the other's balance",
      );
    });
  }

  /** RULES.md §7 and §8: anyone publishes the outcome with its proof, and it counts for the record and the season. */
  private async publish(): Promise<void> {
    await this.step("publish", "Bob publishes the outcome with the KMS proof", async (step) => {
      const [a, b] = [this.facts("a"), this.facts("b")];
      const duelId = this.state.duel;
      const season = this.state.season;
      check(duelId !== undefined && season !== undefined, "the duel was fought");
      const duel = await this.read<DuelView>("duelOf", [duelId]);

      let outcome = this.kept<{ creatorWon: boolean; proof: Hex }>(step);
      if (!outcome) {
        outcome = await decryptOutcome(this.connection, this.bob.sdk, duel.creatorWins);
        this.keep(step, outcome);
      }
      const expected = outcomeByTheRules(a, b);
      const matchup = `${elementName(a.element)} at level ${a.level} against ${elementName(b.element)} at level ${b.level}`;
      if (expected === undefined) {
        this.note(step, `${matchup}: the same element and level, so the encrypted coin decided`);
      } else {
        check(
          outcome.creatorWon === expected,
          `${matchup} goes to the ${expected ? "creator" : "challenger"} by RULES.md §7`,
        );
        this.note(
          step,
          `${matchup}: the ${expected ? "creator" : "challenger"} wins by RULES.md §7, and so the KMS decrypted`,
        );
      }

      if (!step.sent) {
        const lie = await this.refused(this.bob, "publish", [duelId, !outcome.creatorWon, outcome.proof]);
        // An error that is not one of Garden's comes back as its selector: it is the KMS verifier's.
        check(lie.startsWith("0x"), `the opposite outcome is refused by the KMS verifier, not by Garden's ${lie}`);
        this.keep(step, { ...outcome, lie });
      }
      const receipt = await this.send(step, this.bob, "publish", [duelId, outcome.creatorWon, outcome.proof]);
      const lie = this.kept<{ lie?: string }>(step)?.lie;
      if (lie) this.note(step, `The KMS verifier refused the opposite outcome with the same proof (${lie})`);

      const [winner, loser] = outcome.creatorWon ? [a, b] : [b, a];
      const published = this.event<{ duelId: bigint; winner: bigint; loser: bigint }>(receipt, "DuelPublished");
      check(
        published.winner === winner.id && published.loser === loser.id,
        "DuelPublished names the winner and the loser",
      );
      this.state.creatorWon = outcome.creatorWon;

      const [wins, losses] = await this.read<[number, number]>("recordOf", [winner.id]);
      const [loserWins, loserLosses] = await this.read<[number, number]>("recordOf", [loser.id]);
      check(wins === 1 && losses === 0 && loserWins === 0 && loserLosses === 1, "both records count the duel");
      // RULES.md §8: the result counts for the season the duel was fought in if it is published less than the close
      // delay after that season ends, and afterwards only in the records.
      const inTime = (await this.blockTime(receipt)) < this.seasonEnd(season) + this.params.seasonCloseDelay;
      const [top, topWins] = await this.read<[readonly bigint[], readonly number[], boolean]>("rankingOf", [season]);
      if (inTime) {
        check(
          top[0] === winner.id && topWins[0] === 1 && top[1] === 0n && top[2] === 0n,
          `crystal ${winner.id} alone is ranked in season ${season}, with one win`,
        );
        this.note(
          step,
          `Crystal ${winner.id} won: 1 win in its record and first in season ${season}; crystal ${loser.id} has 1 loss`,
        );
      } else {
        check(
          top[0] === 0n && top[1] === 0n && top[2] === 0n,
          `a result published after season ${season} could be closed does not count for it`,
        );
        this.note(
          step,
          `WARNING: the result was published after season ${season} could be closed, so it counts in the records ` +
            "and not in the season (RULES.md §8): the close will pay no prize",
        );
      }

      // Both crystals covered the stake, so it changed hands (RULES.md §7): the winner took both.
      winner.moved += winner === a ? 2n * duel.stake : duel.stake;
      loser.moved -= loser === a ? 0n : duel.stake;
      const { mana: creatorMana } = await this.verifyCrystal("a", this.alice);
      const { mana: challengerMana } = await this.verifyCrystal("b", this.bob);
      this.note(
        step,
        `The stake moved: crystal ${a.id} holds ${creatorMana} MANA and crystal ${b.id} holds ${challengerMana}`,
      );
    });
  }

  /**
   * RULES.md §8: what a closed season's centre does not pay goes to the season in progress. If the season changed
   * between the rise and the duel, the rise's MANA sits in a season with no winner, and the duel's season would close
   * on an empty centre. That earlier season is closed here, as soon as it can be and while the duel's is in progress,
   * so that its centre carries over and the duel's close has a prize to divide. Usually there is nothing to carry.
   */
  private async carryOver(): Promise<void> {
    const duelSeason = this.state.season;
    check(duelSeason !== undefined, "the duel was fought");
    const earlier = Object.entries(this.state.pots)
      .map(([season, held]) => ({ season: BigInt(season), held }))
      .filter(({ season, held }) => season < duelSeason && held > 0n);
    for (const { season, held } of earlier) {
      await this.step(`carry-${season}`, `Bob closes season ${season}, whose centre holds the rise`, async (step) => {
        if (!step.sent) {
          const closable = this.seasonEnd(season) + this.params.seasonCloseDelay;
          await waitUntil(this.connection, closable, `until season ${season} can be closed`);
        }
        const receipt = await this.send(step, this.bob, "closeSeason", [season]);
        const closed = this.event<{ first: bigint; second: bigint; third: bigint }>(receipt, "SeasonClosed");
        check(closed.first === 0n && closed.second === 0n && closed.third === 0n, `season ${season} had no winner`);
        check(BigInt(await this.read<Hex>("potOf", [season])) === 0n, "the closed season's centre is empty");

        const into = this.seasonAt(await this.blockTime(receipt));
        this.state.pots[season.toString()] = 0n;
        this.state.pots[into.toString()] = (this.state.pots[into.toString()] ?? 0n) + held;
        this.note(step, `Season ${season} had no winner: its ${held} MANA went to the centre of season ${into}`);
        if (into !== duelSeason) {
          this.note(
            step,
            `WARNING: season ${duelSeason}, the duel's, had ended by then, so its close will pay no prize`,
          );
        }
      });
    }
  }

  /** RULES.md §4 and SEASON0.md §6: a transfer seals the level and MANA again for the new owner. */
  private async transfer(): Promise<void> {
    await this.step("transfer", "Alice transfers her crystal to Bob", async (step) => {
      const facts = this.facts("a");
      const [alice, bob] = [this.alice.account.address, this.bob.account.address];
      let before = this.kept<{ level: Hex; mana: Hex; element: Hex; balance: bigint; lastAccrual: bigint }>(step);
      if (!before) {
        const crystal = await this.crystal(facts.id);
        const { mana } = await this.verifyCrystal("a", this.alice);
        before = {
          level: crystal.level,
          mana: crystal.mana,
          element: crystal.element,
          balance: mana,
          lastAccrual: crystal.lastAccrual,
        };
        this.keep(step, before);
      }
      await this.send(step, this.alice, "transferFrom", [alice, bob, facts.id]);

      const after = await this.crystal(facts.id);
      check(after.owner === bob, `crystal ${facts.id} belongs to Bob`);
      check(after.level !== before.level && after.mana !== before.mana, "the level and MANA have new handles");
      check(after.element === before.element, "the element keeps its handle");
      check(after.lastAccrual === before.lastAccrual, "the transfer credited nothing");

      const [level, mana, element] = await decrypt(this.connection, this.bob.sdk, this.garden, [
        after.level,
        after.mana,
        after.element,
      ]);
      check(level === facts.level && mana === before.balance && element === facts.element, "Bob reads what Alice read");
      this.note(
        step,
        `Crystal ${facts.id} is Bob's, with new handles for the same values: ${elementName(facts.element)}, ` +
          `level ${level}, ${mana} MANA, as Bob decrypts them`,
      );

      for (const [name, handle] of Object.entries({ level: after.level, MANA: after.mana })) {
        check(await this.allowed(handle, this.garden), `Garden may compute on the new ${name}`);
        check(await this.allowed(handle, bob), `Bob may read the new ${name}`);
        check(!(await this.allowed(handle, alice)), `Alice may not read the new ${name}`);
        check(!(await this.isPublic(handle)), `the new ${name} is not public`);
      }
      check(await this.allowed(after.element, alice), "Alice keeps knowing the element");
      check(await this.allowed(after.element, bob), "Bob may read the element");
      this.note(
        step,
        "The ACL grants the new level and MANA to Garden and Bob, not to Alice, who keeps the element (RULES.md §4)",
      );

      const by = await refusal(this.alice.sdk, this.garden, [after.level, after.mana]);
      this.note(step, `Alice asked to decrypt the new level and MANA and was refused by ${by}`);
    });
  }

  /** RULES.md §8: once the close delay has passed anyone closes the season, and its centre goes to its top three. */
  private async closeSeason(): Promise<void> {
    await this.step("close", "Alice, who owns nothing now, closes the season", async (step) => {
      const { params } = this;
      const season = this.state.season;
      check(season !== undefined, "the duel was fought");
      const closable = this.seasonEnd(season) + params.seasonCloseDelay;
      if (!step.sent) {
        if ((await chainTime(this.connection)) < closable) {
          check(
            (await this.refused(this.alice, "closeSeason", [season])) === "TooEarlyToClose",
            "a season cannot be closed early",
          );
          this.keep(step, { refusedEarly: true });
        }
        await waitUntil(this.connection, closable, `until season ${season} can be closed`);
      }
      const [top] = await this.read<[readonly bigint[], readonly number[], boolean]>("rankingOf", [season]);
      const receipt = await this.send(step, this.alice, "closeSeason", [season]);
      if (this.kept<{ refusedEarly?: boolean }>(step)?.refusedEarly) {
        this.note(step, "Garden refused to close it before the delay had passed (TooEarlyToClose)");
      }
      const closed = this.event<{ season: bigint; first: bigint; second: bigint; third: bigint }>(
        receipt,
        "SeasonClosed",
      );
      check(
        closed.first === top[0] && closed.second === top[1] && closed.third === top[2],
        "SeasonClosed lists the ranking",
      );
      check((await this.read<[unknown, unknown, boolean]>("rankingOf", [season]))[2], `season ${season} is closed`);
      check(BigInt(await this.read<Hex>("potOf", [season])) === 0n, "the closed season's centre is empty");
      check(
        (await this.refused(this.alice, "closeSeason", [season])) === "AlreadyClosed",
        "a season cannot be closed twice",
      );

      // The centre held what the round paid into it. Each ranked crystal takes its share, rounded down, and the rest
      // goes to the season in progress.
      const pot = this.state.pots[season.toString()] ?? 0n;
      let rest = pot;
      for (const [place, id] of top.entries()) {
        const facts = [this.state.crystals.a, this.state.crystals.b].find((crystal) => crystal?.id === id);
        if (!facts) continue;
        const share = (pot * (params.shares[place] ?? 0n)) / 100n;
        facts.moved += share;
        rest -= share;
        this.note(step, `Crystal ${id}, in place ${place + 1}, took ${share} of the ${pot} MANA in the centre`);
      }
      const into = this.seasonAt(await this.blockTime(receipt));
      this.state.pots[season.toString()] = 0n;
      this.state.pots[into.toString()] = (this.state.pots[into.toString()] ?? 0n) + rest;
      if (rest === pot) {
        // The close still ran, and the checks below hold, but it divided nothing: say so rather than pass in silence.
        const why = pot === 0n ? "its centre was empty" : "no crystal was ranked in it";
        this.note(step, `WARNING: the close of season ${season} paid no prize, because ${why}`);
      }
      if (rest > 0n)
        this.note(step, `The ${rest === pot ? "" : "other "}${rest} MANA went to the centre of season ${into}`);

      // Both crystals are Bob's since the transfer.
      const { mana: first } = await this.verifyCrystal("a", this.bob);
      const { mana: second } = await this.verifyCrystal("b", this.bob);
      this.note(
        step,
        `Crystal ${this.facts("a").id} holds ${first} MANA and crystal ${this.facts("b").id} holds ${second}, ` +
          "as their owner decrypts them",
      );
    });
  }

  /** RULES.md §3, invariant 1: shattering a crystal always returns its charge to its owner. */
  private async shatter(key: string, which: "a" | "b"): Promise<void> {
    const facts = this.facts(which);
    await this.step(key, `Bob shatters crystal ${facts.id}`, async (step) => {
      const bob = this.bob.account.address;
      const receipt = await this.send(step, this.bob, "shatter", [facts.id]);
      this.event<{ tokenId: bigint }>(receipt, "Shattered");
      check(
        (await this.refused(this.bob, "ownerOf", [facts.id])) === "ERC721NonexistentToken",
        "the crystal is burned",
      );

      // Across the block of the shatter Bob paid its gas and received the charge, and nothing else: the round sends
      // one transaction at a time. The step ends by checking that Garden holds one charge fewer.
      const paid = receipt.gasUsed * receipt.effectiveGasPrice;
      let returned = "";
      try {
        const before = await this.balanceAt(bob, receipt.blockNumber - 1n);
        const after = await this.balanceAt(bob, receipt.blockNumber);
        check(after === before - paid + this.params.charge, "the charge came back to its owner");
        returned = `its charge of ${formatEther(this.params.charge)} ETH is back with Bob, `;
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("Check failed")) throw error;
        // A round taken up again long after the shatter: an ordinary node no longer holds the balances of that block.
        this.note(step, "Bob's balance before the shatter can no longer be read from this node");
      }
      const [wins, losses] = await this.read<[number, number]>("recordOf", [facts.id]);
      this.note(step, `Crystal ${facts.id} is burned, ${returned}and its record stays: ${wins} won, ${losses} lost`);
    });
  }

  /**
   * The way out of a round that cannot go on: every crystal the two accounts still own is shattered, after its lobby
   * is cancelled if it waits in one, and what the accounts hold goes back. Nothing is checked here beyond that each
   * transaction is mined, and the round cannot be taken up again afterwards.
   */
  async recover(): Promise<void> {
    try {
      this.state.params = await readParams(this.connection, this.garden, this.abi);
      const last = await this.read<bigint>("lastTokenId");
      for (const player of [this.alice, this.bob]) {
        const [owned] = await this.read<[readonly bigint[], bigint]>("crystalsOf", [player.account.address, 1n, last]);
        for (const id of owned) {
          const waitingIn = (await this.crystal(id)).openLobby;
          if (waitingIn !== 0n) {
            const opened = (await this.read<LobbyView>("lobbyOf", [waitingIn])).openedAt;
            await waitUntil(this.connection, opened + this.params.lobbyTimeout, "for the lobby's timeout");
            await this.send({ title: "", notes: [], done: false }, player, "cancelLobby", [waitingIn]);
          }
          await this.send({ title: "", notes: [], done: false }, player, "shatter", [id]);
        }
      }
      await this.refund();
    } finally {
      this.terminate();
    }
  }

  // -- What the round counts and reads -------------------------------------------------------------------------

  /**
   * Decrypts a crystal's level and balance as `owner` and checks them against the round's own count. The balance
   * Garden holds is the MANA credited up to `lastAccrual`: one for every SECONDS_PER_MANA since the crystal was
   * forged (RULES.md §5), plus or minus everything else that has happened to it.
   */
  private async verifyCrystal(which: "a" | "b", owner: Player): Promise<{ level: bigint; mana: bigint }> {
    const facts = this.facts(which);
    const crystal = await this.crystal(facts.id);
    check(crystal.owner === owner.account.address, `crystal ${facts.id} belongs to ${owner.name}`);
    const [level, mana] = await decrypt(this.connection, owner.sdk, this.garden, [crystal.level, crystal.mana]);
    const accrued = (crystal.lastAccrual - facts.forgedAt) / this.params.secondsPerMana;
    check(level === facts.level, `crystal ${facts.id} is at level ${facts.level}, not ${level}`);
    check(
      mana === accrued + facts.moved,
      `crystal ${facts.id} holds ${accrued + facts.moved} MANA (${accrued} accrued, ${facts.moved} moved), not ${mana}`,
    );
    return { level: level as bigint, mana: mana as bigint };
  }

  /** Returns once the crystal has accrued enough for its credited balance to reach `needed` at its next action. */
  private async waitForMana(which: "a" | "b", needed: bigint): Promise<void> {
    const facts = this.facts(which);
    const { secondsPerMana } = this.params;
    const crystal = await this.crystal(facts.id);
    const credited = (crystal.lastAccrual - facts.forgedAt) / secondsPerMana + facts.moved;
    if (credited >= needed) return;
    const at = crystal.lastAccrual + (needed - credited) * secondsPerMana;
    await waitUntil(this.connection, at, `for crystal ${facts.id} to accrue ${needed - credited} MANA`);
  }

  private crystal(id: bigint): Promise<CrystalView> {
    return this.read<CrystalView>("crystalOf", [id]);
  }

  private get stake(): bigint {
    check(this.state.stake !== undefined, "the stake was chosen");
    return this.state.stake;
  }

  private facts(which: "a" | "b"): CrystalFacts {
    const facts = this.state.crystals[which];
    check(facts !== undefined, `crystal ${which} was forged`);
    return facts;
  }

  /** The season a moment belongs to, as Garden counts them: from 1, at the deployment. */
  private seasonAt(time: bigint): bigint {
    return (time - this.params.genesis) / this.params.seasonLength + 1n;
  }

  private seasonEnd(season: bigint): bigint {
    return this.params.genesis + season * this.params.seasonLength;
  }
}

/** Plays the round, or goes on with one that was interrupted, and writes its record. */
export async function playRound(options: RoundOptions): Promise<void> {
  await withRound(options, (round) => round.play());
}

/** Gives up a round: shatters what its accounts own and sends back what they hold. */
export async function recoverRound(options: RoundOptions): Promise<void> {
  await withRound(options, (round) => round.recover());
}

async function withRound(options: RoundOptions, run: (round: Round) => Promise<void>): Promise<void> {
  const connection = await connect(options.rpcUrl);
  const garden = options.garden ?? latestDeployment(connection.chain.id, "round")?.address;
  if (!garden) {
    throw new Error("No Garden to play on: deploy one with `--sig 'round()'`, or name one with GARDEN_ADDRESS.");
  }
  const statePath =
    options.statePath ?? resolve(PACKAGE_ROOT, `.round/${connection.chain.id}-${garden.toLowerCase()}.json`);
  const unlock = lockState(statePath);
  try {
    const state = loadState(statePath, connection.chain.id, garden);
    await run(new Round(connection, garden, state, statePath, options));
  } finally {
    unlock();
  }
}

function address(name: string, value: string | undefined): Address | undefined {
  if (value === undefined || value === "") return undefined;
  if (!isAddress(value)) throw new Error(`${name} is not an address: ${value}`);
  return value;
}

async function main(): Promise<void> {
  const rpcUrl = process.env.SEPOLIA_RPC_URL;
  if (!rpcUrl) throw new Error("Set SEPOLIA_RPC_URL to the node the round talks to.");
  if (process.argv.includes("--record")) {
    // Writes the record again from the chain and what is on disk, without playing: after the Season 0 deployment.
    const connection = await connect(rpcUrl);
    const garden =
      address("GARDEN_ADDRESS", process.env.GARDEN_ADDRESS) ?? latestDeployment(connection.chain.id, "round")?.address;
    const statePath = garden && resolve(PACKAGE_ROOT, `.round/${connection.chain.id}-${garden.toLowerCase()}.json`);
    const state = garden && statePath ? loadState(statePath, connection.chain.id, garden) : undefined;
    console.log(`Record written to ${await writeRecord(connection, state)}`);
    return;
  }
  const refundTo = address("ROUND_REFUND_TO", process.env.ROUND_REFUND_TO);
  if (!refundTo) throw new Error("Set ROUND_REFUND_TO to the address that takes back what the round does not spend.");
  const options = { rpcUrl, garden: address("GARDEN_ADDRESS", process.env.GARDEN_ADDRESS), refundTo };
  if (process.argv.includes("--recover")) await recoverRound(options);
  else await playRound(options);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    () => process.exit(0),
    (error) => {
      console.error(`\n${error instanceof Error ? error.stack ?? error.message : String(error)}`);
      process.exit(1);
    },
  );
}
