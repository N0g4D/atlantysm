# Atlantysm

> A greenhouse the size of a city. Palms lean over neoclassical colonnades, escalators drift
> between mezzanines of glass, and the afternoon light falls pale blue on tiled floors. At the
> centre, suspended and silent, an Ethereum monolith. Around it, at small white tables, people play —
> cards laid out, tokens counted, a cat asleep between the chairs. Nobody is fighting for territory
> here. They came to test their crystals against one another, and the garden simply keeps the score.

![Atlantysm Concept](./docs/assets/banner.jpg)

**Season 0 is a confidential game on Zama's FHEVM, live on Sepolia.** Every crystal is an ERC-721 token whose
element, level and MANA only its owner can read. A duel is fought on encrypted data the moment a challenger joins,
and the chain learns only who won, with a decryption proof that the contract checks.

**Play** [atlantysm.vercel.app](https://atlantysm.vercel.app) ·
**Contract** [`Garden` on Sepolia](https://sepolia.etherscan.io/address/0xFbE59756098f26af7A8d8FaA93cdb51b9E313888#code)
(verified) · **Rules** [`docs/RULES.md`](docs/RULES.md) · **Design** [`docs/SEASON0.md`](docs/SEASON0.md)

---

## Season 0

### Why the game needs FHE

On a transparent chain every element and level would be public. Nobody would accept a duel they could see they
would lose, so the only duels left would be the ones decided in advance. With the state encrypted, a duel is a
contest of deduction and nerve: each player knows its own crystal, everyone sees the stakes, the records and who
won, and the rest has to be guessed.

Hiding the state is not enough on its own. The game computes on secrets that no single party holds:

- **A duel between two secrets.** The outcome depends on the elements and levels of two crystals that belong to two
  different players. `Garden` computes it on ciphertexts, so nobody, the builders included, ever sees both.
- **Randomness nobody sees.** A crystal's element is drawn with encrypted on-chain randomness when it is forged.
  The forger learns it only by decrypting its own crystal.
- **Choices that look the same.** Attuning a crystal is an encrypted choice, *rise* or *hold*. A rise, a rise
  refused for lack of MANA and a hold run the same operations and leave the same trace.
- **A prize nobody reads.** Spent MANA flows into an encrypted centre, paid out in encrypted shares when each season
  is closed. Its total is never published.

The MUD MVP further down hid a move only until both players revealed it, with commit–reveal and a one-hour window.
Season 0 keeps the crystals themselves secret, and a duel resolves when the challenger joins: nobody has to come
back to reveal anything.

### What is public, and what is secret

| Data | Who can read it |
|---|---|
| A crystal's element | Its owner, and everyone who has owned it |
| Its level and MANA | Its owner |
| What an attunement did | Its owner. Others see only that one happened |
| Lobbies, stakes and records | Everyone |
| Who won a duel | Everyone, once the result is published |
| Whether a duel's stake moved | The two players |
| The centre, the season's prize | Nobody |

The full table, with its exceptions and what a transfer leaves behind, is
[`RULES.md` §9](docs/RULES.md#9-what-is-public-what-is-secret).

### The game

1. **Forge** a crystal for a charge of 0.01 Sepolia ETH, which comes back whenever the crystal is shattered. It is
   born at level 1 with 0 MANA, and its element is drawn by chance: Fire, Water or Earth.
2. **MANA** flows to every crystal, 100 a day: one every 14 minutes 24 seconds.
3. **Attune** it in the Sanctuary with an encrypted *rise* or *hold*. Rising from level L costs 50 × L² MANA, up to
   level 10.
4. **Duel** in the Arena. A player opens a lobby with one crystal and a public stake of 10 to 100 MANA, and anyone
   can join it with a crystal of their own. Water beats Fire, Fire beats Earth and Earth beats Water. Between equal
   elements the higher level wins, and an encrypted coin settles a full tie. The stake goes to the winner only if
   both crystals could cover it.
5. **Publish** the result: anyone can have the winner decrypted and submit it with the KMS's proof. It counts for its
   season if it is published within an hour of the season's end.
6. **Close** the season. Season 0's seasons last three days, from 4 December 2026 at 11:34 UTC. Crystals are ranked
   by wins, and once the hour has passed anyone can close the season, which pays the centre to the top three in
   encrypted shares of 50%, 30% and 20%.

### How to play

Open [atlantysm.vercel.app](https://atlantysm.vercel.app) on a desktop browser with MetaMask (Chrome, Brave, Edge or
Firefox), on Sepolia. A player needs about 0.05 Sepolia ETH from a faucet: 0.01 for a crystal's charge, the rest for
gas.

The app speaks Italian:

| In the app | What it does |
|---|---|
| Collega il wallet | Connects the wallet |
| I tuoi cristalli → Forgia un cristallo | Forges a crystal |
| Decifra | Decrypts your crystals, once the wallet signs a permit that lasts a day |
| Sali · Resta | Attunes the crystal: rise or hold |
| L'Arena → Apri la sfida | Opens a lobby |
| Entra nella sfida → Combatti | Joins a lobby and fights |
| Pubblica il risultato | Publishes a duel's result |
| Classifica | Shows the season in progress: its countdown, its top three and the score of your crystals |
| Classifica → Chiudi la stagione | Closes a season that ended at least an hour ago, which pays its centre to the top three |
| Frantuma | Shatters the crystal and returns its charge |

A new crystal can cover the smallest stake after 2 hours 24 minutes, and rise to level 2 after 12 hours. To try a
duel alone, use two accounts.

### How it is built

| Path | What it is |
|---|---|
| [`packages/garden`](packages/garden) | `Garden.sol`, the game's only contract, with its tests and scripts: Foundry and FHEVM 0.13 |
| [`packages/app`](packages/app) | The app: React, Vite, wagmi, viem and Zama's React SDK 3.9 |
| [`docs/RULES.md`](docs/RULES.md) | The game |
| [`docs/SEASON0.md`](docs/SEASON0.md) | The technical design: the encrypted logic, the HCU budget, the client, the tests and the deployment |
| [`docs/DESIGN.md`](docs/DESIGN.md) | The visual identity |
| [`docs/season0-deployment.md`](docs/season0-deployment.md) | The deployment, and a full round played on Sepolia |

**One immutable contract.** `Garden` holds every encrypted value and has no owner, no admin, no proxy and no pause.
Every parameter is a constructor argument, so a fix is a new deployment. A MUD World could not keep that promise:
FHEVM grants access to a contract's address, which an upgraded System would lose, and the namespace owner could
rewrite any table.

**The encrypted logic** ([`SEASON0.md` §2.2](docs/SEASON0.md#22-encrypted-logic-normative)):

- The element is `FHE.randEuint16()` reduced modulo 3. The coin of a full tie is `FHE.randEbool()`, drawn on every
  join so that nothing depends on the inputs.
- Every branch that depends on a secret is an `FHE.select`, so every path runs the same operations: a refused rise
  costs what a rise costs, and a duel whose stake stayed looks like one whose stake moved.
- A crystal's values are granted to its owner and to `Garden` only. A transfer reseals the level and MANA for the new
  owner; the element never changes, so whoever owned the crystal keeps knowing it.
- A duel's outcome is the only value ever made publicly decryptable (`FHE.makePubliclyDecryptable`). `publish`
  checks the KMS's signatures with `FHE.checkSignatures` before it counts the result.

**The HCU budget** of the main calls, measured on the test stack, with Sepolia's own HCU limiter counting the same per
transaction ([`SEASON0.md` §2.6](docs/SEASON0.md#26-hcu-budget)):

| Function | HCU per transaction | Depth |
|---|---|---|
| `forge` | 664,096 | 603,032 |
| `attune` | 1,420,064 | 909,032 |
| `openLobby` | 466,064 | 466,000 |
| `joinLobby`, the duel | 2,045,096 | 906,000 |
| `publish` | 0 | 0 |
| `closeSeason` | 4,773,000 | 1,728,000 |

Each stays below half of the caps, 20,000,000 per transaction and 5,000,000 in depth.

**The app decrypts on request.** Nothing is decrypted until the player clicks *Decifra* and signs a permit. What is
decrypted lives in memory only, and disappears when the account or the chain changes. Inputs are encrypted in a
worker, and the page is cross-origin isolated, so the SDK proves them on every core: an encryption takes about 3.5
seconds in Chrome instead of 6.

### On Sepolia

| | |
|---|---|
| Season 0's `Garden` | [`0xFbE59756098f26af7A8d8FaA93cdb51b9E313888`](https://sepolia.etherscan.io/address/0xFbE59756098f26af7A8d8FaA93cdb51b9E313888#code), verified with an exact match, deployed on 4 December 2026 at 11:34 UTC |
| The round's `Garden` | [`0x8534803B6BeA860F54A20E1376A8B2Ea25295D88`](https://sepolia.etherscan.io/address/0x8534803B6BeA860F54A20E1376A8B2Ea25295D88#code), the same code with its seasons compressed |
| Zama's host contracts | The ones `ZamaEthereumConfig` names in `@fhevm/solidity` 0.13 |

Before the app existed, a script played the whole game on Sepolia against Zama's coprocessors and KMS: two crystals
forged, a rise, a lobby cancelled, a duel whose stake moved, its result published, a transfer, a season closed and
both crystals shattered. After each of its 12 transactions it checked what the rules say must have happened, by
decrypting as each owner and by reading the ACL for who may decrypt what. Every transaction is in
[`docs/season0-deployment.md`](docs/season0-deployment.md).

### Tests

They need Node 24, pnpm 9 and Foundry 1.7.1.

```bash
pnpm install
pnpm --filter garden build
pnpm --filter garden test   # 161 Foundry tests, then the round on a local node, played three ways
pnpm --filter app test      # types, the committed ABI, the pages vercel.json serves, and the season arithmetic
pnpm --filter app e2e       # 118 checks of the app in headless Chrome: two players duel and close a season on a local node
```

CI runs them all on every pull request and every push to `main`. The Foundry suites follow the rules section by
section (`Crystals`, `Mana`, `Sanctuary`, `Arena`, `Seasons`), and three test what FHE is there for:

- **`Privacy`.** A stranger cannot decrypt any crystal. After a transfer, the previous owner cannot decrypt the new
  level and MANA. Fuzzed over random histories, each crystal's level and MANA are granted to its owner and to no
  other player. No event or revert tells a rise from a refused rise or a hold, or a duel whose stake moved from one
  whose stake stayed.
- **`Conservation`**, fuzzed. The ETH that `Garden` holds always equals the charges of the live crystals, and MANA is
  neither created nor lost.
- **`Hcu`.** The cost of every call, pinned to the table above.

`test/fork/Sepolia.t.sol` runs the deployment and every call against Sepolia's host contracts when `SEPOLIA_RPC_URL`
is set. To play locally, `pnpm --filter garden anvil` serves Season 0's `Garden` on a local node with Zama's cleartext
stack, and `pnpm --filter app dev --mode anvil` plays on it. Against Sepolia, copy `packages/app/.env.example` to
`packages/app/.env` and run `pnpm --filter app dev`.

### Trust and known limits

- `Garden` trusts Zama's protocol. Its host contracts decide who may decrypt what, so whoever can upgrade them is
  trusted with the secrets too, and while Zama pauses them no crystal can act and the charges wait
  ([`RULES.md` §3](docs/RULES.md#3-invariants)).
- Three weaknesses are accepted in Season 0, where nothing has value, and must be resolved before mainnet. A player can
  duel its own crystals to inflate its wins; a lobby's creator can get ahead of any challenger; and a new crystal can
  fight without risking a stake ([`RULES.md` §8](docs/RULES.md#8-seasons-and-the-centre)).
- Season 0 simulates MANA. Before mainnet, the Monolith stakes the charges and MANA becomes their yield
  ([`RULES.md` §11](docs/RULES.md#11-season-0-and-after)).

---

## Before Season 0: the MUD MVP

> Frozen in `packages/contracts` and `packages/client`, and no longer deployed. It stays, with its 152 tests, as the
> prototype Season 0 grew out of, and everything below describes it.

Atlantysm is a techno-fantasy world where Magic Crystals are not items in an inventory. They are
autonomous entities: each one owns a wallet, holds its own energy, and steps into the arena on its
own behalf. You do not *play as* a crystal. You **instruct** one.

---

### What Atlantysm Is

Atlantysm is a **Fully On-Chain Game (FOCG)** built on **MUD v2**. There is no game server, no
authoritative backend, and no off-chain simulation reconciled after the fact. The entire game
state — identity, energy, progression, matches, and their outcomes — lives in MUD tables inside a
single `World` contract, and every rule that changes it is a `System`.

The client is a projection. Close it, replace it, or write your own: the game is unaffected.

```
                         ┌─────────────────────────────────┐
   React client ────────▶│           MUD World             │
   (a view, not a truth) │  tables = state, systems = rules│
                         └─────────────────────────────────┘
                                ▲                  ▲
                                │                  │
                   ERC-721 / ERC-20 facades   ERC-6551 accounts
                   (project state outward)    (the players themselves)
```

**Architecture at a glance**

| Layer | Contracts |
| --- | --- |
| Systems (rules) | `CrystalForgeSystem` · `ProgressionSystem` · `ArenaSystem` · `TokenBridgeSystem` |
| Tables (state) | 12 tables, incl. `CrystalData` · `ManaBalance` · `ArenaLobby` · `MatchCommitment` |
| Identity | `AtlantysmAccount` (ERC-6551) · `CrystalIdentityLib` |
| Facades | `CrystalNFT` (ERC-721) · `ManaToken` (ERC-20) |

---

### Core Features — The Engineering

#### 1. Token Bound Accounts (ERC-6551): the NFT *is* the player

Every System resolves an actor with a single line:

```solidity
bytes32 entity = bytes32(uint256(uint160(_msgSender())));
```

That line fixes the identity model for the whole game. An entity must be an **address**, because
only an address can call — and it must be the crystal's **ERC-6551 token bound account**, because
the crystal is the thing that acts. Two simpler models are ruled out by construction:

- the entity **cannot be the owner's address** — ownership is transferable and one human may hold
  many crystals, so an owner-keyed model would cap every wallet at one crystal and drag a crystal's
  entire history along with each sale;
- the entity **cannot be a hash of the `tokenId`** — nothing can ever call as such a value, so the
  crystal could be minted but never play.

`CrystalNFT.mint` therefore deploys the account in the same transaction that forges the token. The
human then *instructs* the crystal:

```solidity
account.callSystem(world, abi.encodeCall(IProgressionSystem.app__claimStarterMana, ()));
```

`msg.sender` at the World is the account; MUD appends it as trusted `_msgSender()` context; every
identity check downstream resolves to the crystal, not to the person behind it.

**Authority is derived, never stored:**

```
MUD CrystalOwner ──▶ CrystalNFT.ownerOf ──▶ AtlantysmAccount.owner ──▶ who may execute
```

There is no access list to keep in sync. Selling a crystal hands over its account in the very
transaction that moves the token, because both ends read the same table.

#### 2. Facade Architecture (ERC-721 / ERC-20): tokens project state, they do not hold it

`CrystalNFT` and `ManaToken` hold **no ownership or balance state of their own**. `ownerOf`,
`balanceOf` and `totalSupply` read back from MUD; every write is delegated to `TokenBridgeSystem`,
which accepts calls from exactly two registered addresses and no others.

The dependency points **one way — facade → World → System**. No System ever calls a token contract.
That is a security property rather than a layering preference: a System calling outward would hand
a reentrancy lever to whoever controls a replaceable facade address, whereas with the arrow this way
round the replaceable code is always the *outer* frame, and every table write has settled before it
regains control.

Because minting is routed through the facade, MUD state and the ERC-721 `Transfer` log **cannot
drift** — a crystal that exists without an event announcing it is unreachable, not merely
discouraged.

> **Known limit, stated plainly.** ERC-20 `Transfer` events cover holder-to-holder movement only.
> Faucet issuance, level-up burns and arena settlement change balances inside Systems called
> directly by a crystal's account — they must be, since each is identity-gated — and a contract
> cannot emit an event for a state change that happens elsewhere. `balanceOf` and `totalSupply` are
> always correct; an indexer rebuilding balances from `Transfer` events alone will drift. The
> canonical stream is MUD's own `Store_*` events.

#### 3. Deterministic Commit–Reveal: elemental combat without a trusted referee

Moves are committed before a match begins and opened only afterwards, so no participant can compute
the outcome before deciding to join. Nothing block-derived is read at any point — no `blockhash`, no
`prevrandao`, no timestamp in the damage formula.

```
lobbyId    = keccak256(abi.encode(challengerEntity, lobbySalt))            // ABI-encoded, 64 bytes
commitment = keccak256(abi.encodePacked(lobbyId, playerEntity, move, salt)) // packed, 97 bytes
```

The two encodings **differ**, and confusing them fails silently: the contract only ever sees a hash,
so a wrong commitment is not rejected at commit time — it is rejected an hour later, when the reveal
is refused and the match is lost by timeout with the wager already escrowed. The client's viem
implementation was therefore cross-checked against `cast` on identical inputs before any UI was
built on it; both hashes matched and the packed preimage measured exactly 97 bytes, confirming that
the move packs as a **single byte** (a Solidity enum is a `uint8` — encoding it as `uint256` would
shift the salt by 31 bytes).

Binding `lobbyId` and `playerEntity` into the hash means a commitment cannot be replayed in another
match, nor worn by another player. It does **not** make a weak salt safe: both bound values are
public, so the salt is what hides the move.

**The elemental triangle** is a strict cycle — every element beats exactly one and loses to exactly
one, so none is dominant:

| Move | Beats | Loses to |
| --- | --- | --- |
| 🜄 Water | Fire | Earth |
| 🜂 Fire | Earth | Water |
| 🜃 Earth | Water | Fire |

Damage is `level`, doubled for the side holding the elemental advantage. Equal damage is a draw and
refunds both sides. A player who refuses to reveal does not strand the pot: once the one-hour window
closes, `claimTimeout` awards everything to whoever *did* reveal, so withholding a reveal never
beats revealing.

#### 4. A Deflationary Economy

| Lever | Mechanism | Value |
| --- | --- | --- |
| Sybil gate | Exact ETH payment to mint | `0.01 ether` (configurable, never frozen) |
| Issuance | Starter mana faucet, once per crystal for life | `100 MANA` |
| Sink | Level-up cost, **quadratic**, burned | `50 × level² MANA` |
| Settlement | Arena payouts | strictly zero-sum |

Minting is permissionless but **priced**: sybil resistance is a cost floor, not a prohibition. The
faucet is bounded per *crystal*, so the mint price is what ultimately bounds mana issuance.

The level ladder is quadratic while combat damage stays **linear** in level. That asymmetry is the
point: under a linear price, power was exactly proportional to spend and an old crystal accumulated
an unbounded permanent edge. Squaring the cost makes each additional point of power cost strictly
more than the last.

Payment must be **exact** — overpaying reverts too. Returning change would mean sending ETH back
mid-mint, a reentrancy surface bought for nothing when the price is readable before the call.

---

### The Game Loop

| # | Step | What happens |
| --- | --- | --- |
| **1** | **The Forge** 🔥 | Pay the mint price in ETH. A crystal is born at level 1 and its ERC-6551 account is deployed in the same transaction. |
| **2** | **The Sanctuary — Faucet** 💧 | The crystal draws its one and only starter grant of 100 MANA, calling the World *as itself*. |
| **3** | **The Sanctuary — Ascension** 📈 | Burn `50 × level²` MANA to raise the level. Higher level means higher damage — and a strictly steeper next step. |
| **4** | **The Arena** ⚔️ | Stake mana, commit a hidden element, wait for a challenger, reveal, settle. The winner takes the pot; a draw refunds both. |

---

### Tech Stack

| Domain | Choice |
| --- | --- |
| On-chain framework | **MUD v2** (`2.2.23`) — ECS, tables & systems |
| Contracts | **Solidity `^0.8.24`**, **OpenZeppelin 5** |
| Toolchain & tests | **Foundry** (`forge`) — 152 tests across 6 suites |
| Client | **React 18** + **Vite** |
| Chain access | **viem** |
| Styling | **Tailwind CSS 3** — a custom *Soft Brutalism* system: flat fills, 2px `ink` outlines, hard offset shadows, no blur, no UI library |
| Standards | ERC-721 · ERC-20 · ERC-6551 · ERC-1271 · ERC-165 |

---

### Getting Started

Requires **Node 24**, **pnpm 9**, and **Foundry**.

```bash
pnpm install                                                    # install the workspace (contracts + client + garden)
cp packages/contracts/.env.example packages/contracts/.env      # local deployer key; `.env` is gitignored
pnpm dev                                                        # mprocs: anvil, contract deploy + watch, client, and the MUD explorer
```

The `.env` step is not optional: without it the deploy stops at `Missing PRIVATE_KEY environment
variable`. The example file carries anvil's well-known first key, and its Sepolia values are ignored
on a local chain.

On Node 24 the explorer pane crashes on its first block. The MUD indexer behind it was written for
`better-sqlite3` 8, which does not build on Node 24, and the version 12 installed instead refuses its
transactions (see `docs/SEASON0.md` §3). The rest of `pnpm dev` works: the client syncs over RPC.

Open <http://localhost:3000>. The client uses a **burner wallet** generated in your browser, so
there is no connect flow — but it starts with zero ETH, and minting costs real ETH. Fund it with
**“top up”** in the MUD Dev Tools panel (bottom right) before forging your first crystal.

```bash
pnpm test        # 152 contract tests (deploys a World, then runs forge test) + client typecheck + garden tests
pnpm build       # contracts codegen + client production bundle + garden build
```

---

### Project Status

The MVP is in **code freeze**. The full loop — forge → faucet → ascension → arena → settlement — has
been played end to end in a browser against a live chain, with no test-only shortcuts.

Ratified as non-blocking, and worth knowing before extending the client:

- **Commit secrets live in `localStorage` only.** Clearing site data or switching device means a
  move can no longer be revealed, and the match is lost by timeout. An export/import path, or
  deterministic derivation from a wallet signature, is the natural fix.
- **No loading or error boundary in the client.** The page is blank until the MUD sync completes.
- **No client-side test suite.** All 152 tests cover the contracts; client verification so far has
  been manual.

---

### Roadmap — V2

**Crysm integration.** The next chapter opens Atlantysm to **Crysm**, an external power-app that
extends what a crystal *is* beyond level and energy — resonance, affinity, lineage, and traits that
outlive a single match.

The ECS architecture is what makes this additive rather than disruptive. New parameters arrive as
**new MUD tables** keyed by the same entity, and new `System` contracts to move them. Nothing
already deployed has to change:

```ts
// mud.config.ts — V2 sketch
CrystalResonance: {
  schema: { id: "bytes32", affinity: "uint16", attunement: "uint8" },
  key: ["id"],
},
```

> Because a crystal's identity is its ERC-6551 account — a permanent address, not a row that can be
> re-keyed — any future table, System, or external application can attach state to an existing
> crystal without migrating a single record. The entity is the join key across the whole ecosystem.

Also on the horizon: transfer locks during active matches, an on-chain record of historical levels,
richer `tokenURI` metadata projecting live `CrystalData`, and calibrated economic parameters.

---

<p align="center"><em>Atlantysm — fully on-chain, MUD v2.</em></p>
