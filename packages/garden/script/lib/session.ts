import type { ZamaSDK } from "@zama-fhe/sdk";
import {
  BaseError,
  BlockNotFoundError,
  ContractFunctionRevertedError,
  createTestClient,
  createWalletClient,
  encodeFunctionData,
  formatEther,
  http,
  keccak256,
  parseEther,
  parseEventLogs,
  TransactionNotFoundError,
  WaitForTransactionReceiptTimeoutError,
  type Abi,
  type Address,
  type Hex,
  type Log,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { sleep, type Connection } from "./chain.ts";
import { createSdk } from "./fhe.ts";
import { gardenAbi, type Params } from "./garden.ts";
import { isAllowed, isPubliclyDecryptable } from "./hosts.ts";
import { saveState, type RoundState, type Step } from "./state.ts";

/** What a transaction is given over its estimate. The estimate is exact unless a block boundary moves an accrual. */
const GAS_HEADROOM = 130n;
/**
 * What an account is given for a call before the node is asked what the call takes: viem puts the fees in the
 * question, and a node tries no more gas than the account can pay for. More than any call of the round: the costliest,
 * joining a lobby, takes 2.2 million gas on Sepolia (SEASON0.md §6).
 */
const GAS_PER_CALL = 3_000_000n;
/** How long a transaction is waited for before the round stops, to be run again. */
const MINED_WITHIN = 15 * 60_000;
/**
 * How long reads stay pinned to the block of the round's latest transaction. Long enough for every node behind a
 * public endpoint to have that block, and far shorter than the 128 blocks, about 25 minutes, whose state an ordinary
 * node keeps.
 */
const PINNED_FOR = 60_000;

/** One of the round's two accounts, with Zama's SDK signing as it. */
export interface Player {
  name: string;
  account: PrivateKeyAccount;
  wallet: WalletClient;
  sdk: ZamaSDK;
}

/**
 * A call to Garden. The ABI is read from the build when the script runs, so the compiler knows no function's
 * arguments or whether it takes ETH: viem checks them against the ABI when it encodes the call.
 */
interface Call {
  account: PrivateKeyAccount;
  address: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
  value: bigint;
}

interface Fees {
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

export function check(condition: boolean, what: string): asserts condition {
  if (!condition) throw new Error(`Check failed: ${what}`);
}

/** The contract's revert behind an error from viem, if that is what it is. */
function revertOf(error: unknown): ContractFunctionRevertedError | undefined {
  const cause =
    error instanceof BaseError ? error.walk((inner) => inner instanceof ContractFunctionRevertedError) : undefined;
  return cause instanceof ContractFunctionRevertedError ? cause : undefined;
}

/**
 * How the round talks to the chain, apart from what it plays: two funded accounts, steps that are saved and taken
 * up again, transactions that are never sent twice, and reads that do not trust a node that has fallen behind.
 */
export abstract class Session {
  protected readonly abi: Abi = gardenAbi();
  protected readonly alice: Player;
  protected readonly bob: Player;
  /**
   * The block of the latest transaction this run has seen mined, and when. For a while Garden is read there, not at
   * whatever a node calls its latest block: a public endpoint spreads its calls over several nodes, and one that is a
   * block behind would answer with the state from before the transaction.
   */
  private head: { block: bigint; at: number } | undefined;

  constructor(
    protected readonly connection: Connection,
    protected readonly garden: Address,
    protected readonly state: RoundState,
    private readonly statePath: string,
    /** Where what the two accounts still hold goes at the end. */
    private readonly refundTo: Address,
    /** Called after each step, with its key. A test moves the chain here, as time would on Sepolia. */
    private readonly afterStep?: (key: string) => Promise<void>,
  ) {
    this.alice = this.player("Alice", state.keys.alice);
    this.bob = this.player("Bob", state.keys.bob);
  }

  /** Releases what the SDKs hold. */
  protected terminate(): void {
    this.alice.sdk.terminate();
    this.bob.sdk.terminate();
  }

  // -- Steps ---------------------------------------------------------------------------------------------------

  /** Runs a step once: a step already done is skipped, and one interrupted goes on from its transaction. */
  protected async step(key: string, title: string, run: (step: Step) => Promise<void>): Promise<void> {
    const earlier = this.state.steps[key];
    if (earlier?.done) {
      console.log(`\n✓ ${title} (done earlier)`);
      return;
    }
    const step: Step = earlier ?? { title, notes: [], done: false };
    step.title = title;
    step.notes = [];
    this.state.steps[key] = step;
    console.log(`\n▸ ${title}`);
    // What the round counts in the clear changes only if the whole step holds: a step that fails halfway is run
    // again from its transaction, and must not count twice.
    const counted = structuredClone({ crystals: this.state.crystals, pots: this.state.pots });
    try {
      await run(step);
      await this.assertChargesHeld();
    } catch (error) {
      Object.assign(this.state, counted);
      throw error;
    }
    delete step.kept;
    step.done = true;
    this.save();
    await this.afterStep?.(key);
  }

  /** Keeps for the step what it must not work out twice if it is interrupted (see `Step.kept`). */
  protected keep(step: Step, value: unknown): void {
    step.kept = value;
    this.save();
  }

  protected kept<T>(step: Step): T | undefined {
    return step.kept as T | undefined;
  }

  /** A line for the record, about what the step showed. */
  protected note(step: Step, text: string): void {
    step.notes.push(text);
    console.log(`  ${text}`);
  }

  protected save(): void {
    saveState(this.statePath, this.state);
  }

  // -- Sending -------------------------------------------------------------------------------------------------

  /**
   * Sends the step's transaction and waits for it. The transaction is signed and saved before the node hears of it,
   * and a round that is taken up again sends those same bytes: wherever it stopped, it neither sends a second
   * transaction nor loses track of the first.
   */
  protected async send(
    step: Step,
    player: Player,
    functionName: string,
    args: readonly unknown[],
    value = 0n,
  ): Promise<TransactionReceipt> {
    const client = this.connection.publicClient;
    if (!step.sent) {
      const call: Call = { account: player.account, address: this.garden, abi: this.abi, functionName, args, value };
      // The fees are asked once and signed into the transaction, so that what the sender is given is what the
      // transaction can cost, to the wei.
      const fees = await this.fees();
      // A node estimates nothing for an account that cannot pay, so the sender is funded before and after.
      await this.ensureFunded(player, value + GAS_PER_CALL * fees.maxFeePerGas);
      // A call that would revert stops here, with Garden's own error.
      const gas = ((await this.estimate(call)) * GAS_HEADROOM) / 100n;
      await this.ensureFunded(player, value + gas * fees.maxFeePerGas);
      const request = await player.wallet.prepareTransactionRequest({
        account: player.account,
        chain: this.connection.chain,
        to: this.garden,
        data: encodeFunctionData({ abi: this.abi, functionName, args }),
        value,
        gas,
        ...fees,
      });
      const raw = await player.wallet.signTransaction(request as never);
      step.by = player.name;
      step.sent = { hash: keccak256(raw), from: player.account.address, raw };
      this.save();
    }
    if (step.sent.raw && !(await this.known(step.sent.hash))) await this.broadcast(step.sent.raw);

    let receipt: TransactionReceipt;
    try {
      receipt = await client.waitForTransactionReceipt({ hash: step.sent.hash, timeout: MINED_WITHIN });
    } catch (error) {
      if (!(error instanceof WaitForTransactionReceiptTimeoutError)) throw error;
      throw new Error(
        `${functionName} (${step.sent.hash}) was not mined within ${MINED_WITHIN / 60_000} minutes. ` +
          "Run the round again to go on waiting for it.",
        { cause: error },
      );
    }
    if (receipt.status !== "success") {
      const hash = step.sent.hash;
      delete step.sent;
      this.save();
      throw new Error(`${functionName} reverted on chain in ${hash}.`);
    }
    delete step.sent.raw;
    step.sent.block = receipt.blockNumber;
    step.sent.gasUsed = receipt.gasUsed;
    this.mined(receipt);
    this.save();
    console.log(
      `  ${functionName} by ${player.name}: ${step.sent.hash} (block ${receipt.blockNumber}, ${receipt.gasUsed} gas)`,
    );
    return receipt;
  }

  /** Hands a signed transaction to the node. One that has it already says so in its own words, which is no failure. */
  private async broadcast(raw: Hex): Promise<void> {
    try {
      await this.connection.publicClient.sendRawTransaction({ serializedTransaction: raw });
    } catch (error) {
      const has =
        error instanceof Error && /already known|already imported|already exists|nonce too low/i.test(error.message);
      if (!has) throw error;
    }
  }

  /**
   * The gas a call needs. On Sepolia a refusal is asked about twice more before it is believed: a node a block behind
   * still refuses what the chain has just come to allow, such as a cancel at the very end of its timeout.
   */
  private async estimate(call: Call): Promise<bigint> {
    const attempts = this.connection.network === "sepolia" ? 3 : 1;
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.connection.publicClient.estimateContractGas(call as never);
      } catch (error) {
        if (attempt >= attempts) throw error;
        await sleep(8_000);
      }
    }
  }

  /** Whether the node has the transaction, mined or waiting. */
  private async known(hash: Hex): Promise<boolean> {
    try {
      await this.connection.publicClient.getTransaction({ hash });
      return true;
    } catch (error) {
      if (error instanceof TransactionNotFoundError) return false;
      throw error;
    }
  }

  /**
   * What a transaction offers for gas: the tip the node suggests, over twice the base fee, so that it is still mined
   * if the base fee rises for several blocks before a validator takes it. What it pays is the base fee of its block
   * and the tip, whatever it offered.
   */
  private async fees(): Promise<Fees> {
    const client = this.connection.publicClient;
    const [block, suggested] = await Promise.all([client.getBlock(), client.estimateFeesPerGas()]);
    const tip = suggested.maxPriorityFeePerGas;
    return { maxFeePerGas: 2n * (block.baseFeePerGas ?? 0n) + tip, maxPriorityFeePerGas: tip };
  }

  /** What `gas` can cost at most at today's fees. */
  protected async gasMoney(gas: bigint): Promise<bigint> {
    return gas * (await this.fees()).maxFeePerGas;
  }

  /**
   * Makes sure `player` holds `needed`. Bob is paid by Alice. Alice is paid from outside: on a local node the node
   * is told her balance, and on Sepolia the round asks for a transfer and waits for it.
   */
  protected async ensureFunded(player: Player, needed: bigint): Promise<void> {
    const client = this.connection.publicClient;
    const address = player.account.address;
    const balance = await client.getBalance({ address });
    if (balance >= needed) return;

    if (player === this.bob) {
      const fees = await this.fees();
      // With gas for another call, so that Bob is not paid before each one.
      const value = needed - balance + GAS_PER_CALL * fees.maxFeePerGas;
      // A transfer takes far less gas than a call, so Alice is asked once, before the node prices the transfer.
      await this.ensureFunded(this.alice, value + GAS_PER_CALL * fees.maxFeePerGas);
      await this.sendEth(this.alice, address, value, await this.transferGas(this.alice.account.address, address), fees);
      return;
    }

    if (this.connection.network === "local") {
      const node = createTestClient({
        mode: "anvil",
        chain: this.connection.chain,
        transport: http(this.connection.rpcUrl),
      });
      await node.setBalance({ address, value: needed });
      return;
    }

    // Rounded up to a thousandth of an ETH, so that the amount is easy to type.
    const unit = parseEther("0.001");
    const ask = ((needed - balance + unit - 1n) / unit) * unit;
    console.log(`\nAlice is an account made for this round. She needs ${formatEther(ask)} ETH, sent from your wallet:`);
    console.log(
      `\n  cast send ${address} --value ${formatEther(ask)}ether --rpc-url "$SEPOLIA_RPC_URL" --account <your keystore account>\n`,
    );
    console.log(`What is left comes back to ${this.refundTo} when the round ends. Waiting for it to arrive...`);
    const deadline = Date.now() + 60 * 60_000;
    while ((await client.getBalance({ address })) < needed) {
      if (Date.now() > deadline) throw new Error("No ETH arrived within an hour. Send it and run the round again.");
      await sleep(12_000);
    }
    console.log("Received.");
  }

  /** What the round's two accounts still hold goes back where it came from. */
  protected async refund(): Promise<void> {
    const client = this.connection.publicClient;
    for (const player of [this.bob, this.alice]) {
      const address = player.account.address;
      // Read where the round's last transaction was mined, like Garden: a node that has not seen a charge come back
      // would send less than the account holds.
      const balance = await this.seen(() => client.getBalance({ address, blockNumber: this.pin() }));
      if (balance === 0n) continue;
      const fees = await this.fees();
      const gas = await this.transferGas(address, this.refundTo);
      // The fee is at most the gas times the highest price offered, so this much can always be sent.
      const value = balance - gas * fees.maxFeePerGas;
      if (value <= 0n) {
        console.log(`${player.name} keeps ${formatEther(balance)} ETH, less than sending it back would cost`);
        continue;
      }
      await this.sendEth(player, this.refundTo, value, gas, fees);
      console.log(`${player.name} sent ${formatEther(value)} ETH back to ${this.refundTo}`);
    }
  }

  /**
   * The gas a transfer of ETH from `from` to `to` is given: the node's estimate, with the headroom of a call. Since
   * Glamsterdam (SEASON0.md §6) the gas depends on the recipient: on Sepolia a transfer to an account that does not
   * exist yet takes 204,600, and one to an account that does 21,000. The node is asked without fees, so the sender
   * need only hold the one wei it is asked about.
   */
  private async transferGas(from: Address, to: Address): Promise<bigint> {
    const estimate = await this.seen(() => this.connection.publicClient.estimateGas({ account: from, to, value: 1n }));
    return (estimate * GAS_HEADROOM) / 100n;
  }

  /**
   * Sends ETH from one of the round's accounts and waits for it. A transfer given too little gas is mined all the same
   * and fails, so its receipt is checked: one that failed stops the round, which can then be run again.
   */
  private async sendEth(from: Player, to: Address, value: bigint, gas: bigint, fees: Fees): Promise<void> {
    const hash = await from.wallet.sendTransaction({
      account: from.account,
      chain: this.connection.chain,
      to,
      value,
      gas,
      ...fees,
    });
    const receipt = await this.connection.publicClient.waitForTransactionReceipt({ hash, timeout: MINED_WITHIN });
    this.mined(receipt);
    if (receipt.status !== "success") {
      throw new Error(`${from.name}'s transfer of ${formatEther(value)} ETH to ${to} failed on chain in ${hash}.`);
    }
  }

  // -- Reading -------------------------------------------------------------------------------------------------

  protected read<T>(functionName: string, args: readonly unknown[] = []): Promise<T> {
    return this.seen(
      () =>
        this.connection.publicClient.readContract({
          address: this.garden,
          abi: this.abi,
          functionName,
          args,
          blockNumber: this.pin(),
        }) as Promise<T>,
    );
  }

  /** Whether the ACL lets `account` use `handle`, and decrypt it if it is a user. */
  protected allowed(handle: Hex, account: Address): Promise<boolean> {
    return this.seen(() => isAllowed(this.connection, handle, account, this.pin()));
  }

  /** Whether the ACL lets anyone decrypt `handle`. */
  protected isPublic(handle: Hex): Promise<boolean> {
    return this.seen(() => isPubliclyDecryptable(this.connection, handle, this.pin()));
  }

  /** What `account` holds at the end of `blockNumber`. */
  protected balanceAt(account: Address, blockNumber: bigint): Promise<bigint> {
    return this.seen(() => this.connection.publicClient.getBalance({ address: account, blockNumber }));
  }

  protected async blockTime(receipt: TransactionReceipt): Promise<bigint> {
    const block = await this.seen(() => this.connection.publicClient.getBlock({ blockNumber: receipt.blockNumber }));
    return block.timestamp;
  }

  /** The one event of this name that Garden emitted in the transaction. */
  protected event<T>(receipt: TransactionReceipt, eventName: string): T {
    const logs = parseEventLogs({ abi: this.abi, eventName, logs: receipt.logs as Log[] }) as unknown as {
      address: Address;
      args: T;
    }[];
    const ours = logs.filter((log) => log.address.toLowerCase() === this.garden.toLowerCase());
    check(ours.length === 1, `${eventName} was emitted once in ${receipt.transactionHash}`);
    return (ours[0] as { args: T }).args;
  }

  /**
   * What Garden answers when asked to do something it must refuse: the name of its error, or the selector of an error
   * that is not Garden's, as when a host contract refuses. Nothing is sent. Throws if the call would go through.
   */
  protected async refused(player: Player, functionName: string, args: readonly unknown[]): Promise<string> {
    try {
      await this.seen(() =>
        this.connection.publicClient.simulateContract({
          account: player.account,
          address: this.garden,
          abi: this.abi,
          functionName,
          args,
          blockNumber: this.pin(),
        }),
      );
    } catch (error) {
      const revert = revertOf(error);
      if (revert) return revert.data?.errorName ?? revert.signature ?? revert.raw?.slice(0, 10) ?? "an unnamed revert";
      throw error;
    }
    throw new Error(`Check failed: Garden would have let ${player.name} call ${functionName}.`);
  }

  private mined(receipt: TransactionReceipt): void {
    if (!this.head || receipt.blockNumber >= this.head.block) {
      this.head = { block: receipt.blockNumber, at: Date.now() };
    }
  }

  /**
   * The block to read at: the one of the latest transaction this run has seen mined, while that is news. Later, and
   * in a round taken up again, the node's latest block: by then every node has caught up, and an ordinary one keeps
   * the state of its last 128 blocks only, so a block the round waited half an hour past could no longer be read.
   */
  private pin(): bigint | undefined {
    return this.head && Date.now() - this.head.at < PINNED_FOR ? this.head.block : undefined;
  }

  /**
   * Asks again, a few times, a node that has not yet seen the block it is asked about. Only that: a call that the
   * contract reverts is an answer, and is not asked twice.
   */
  private async seen<T>(ask: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await ask();
      } catch (error) {
        const unseen =
          revertOf(error) === undefined &&
          error instanceof Error &&
          (error instanceof BlockNotFoundError ||
            /block not found|header not found|unknown block|block [^.]*not available/i.test(error.message));
        if (!unseen || attempt >= 6) throw error;
        await sleep(3_000);
      }
    }
  }

  // -- What every step leaves true -----------------------------------------------------------------------------

  protected get params(): Params {
    check(this.state.params !== undefined, "Garden's parameters were read");
    return this.state.params;
  }

  /** RULES.md §3, invariant 1, and SEASON0.md §2.1: Garden holds exactly the charge of every live crystal. */
  private async assertChargesHeld(): Promise<void> {
    const block = this.pin();
    const held = await this.seen(() =>
      this.connection.publicClient.getBalance({ address: this.garden, blockNumber: block }),
    );
    const supply = await this.read<bigint>("totalSupply");
    check(
      held === (this.state.extra ?? 0n) + this.params.charge * supply,
      `Garden holds ${formatEther(held)} ETH for ${supply} live crystals`,
    );
  }

  private player(name: string, key: Hex): Player {
    const account = privateKeyToAccount(key);
    const wallet = createWalletClient({
      account,
      chain: this.connection.chain,
      transport: http(this.connection.rpcUrl),
    });
    return { name, account, wallet, sdk: createSdk(this.connection, wallet) };
  }
}
