# Season 0 — Technical design

> Binding for Season 0. The game itself is specified in [`RULES.md`](RULES.md), and the work is ordered in
> [`TASKS.md`](TASKS.md). When this document and the code disagree, fix one of them in the same pull request.

## 1. Shape of the system

| Path | What it is |
|---|---|
| `packages/garden` | Foundry project. `Garden.sol` implements every rule of `RULES.md` and holds every encrypted value. |
| `packages/garden/script` | `Deploy.s.sol` deploys Garden. `round.ts` plays the scripted round of T09 on Sepolia, and `local.ts` plays it on a local node (§6). `anvil.ts` serves Season 0's Garden on a local node for the app (§4). The keeper (T17) will publish duels and close seasons from here. A result counts for its season only if published within `SEASON_CLOSE_DELAY` of the season's end, so the keeper publishes a season's duels before then. |
| `packages/app` | The React client: Vite, wagmi, viem and Zama's React SDK. UI copy is Italian. It takes Garden's ABI from the build and Garden's address from the environment (§4). |
| `packages/contracts`, `packages/client` | The MUD MVP. Frozen: no new work, and not deployed for Season 0. Its notes (`docs/architecture.md`, `docs/tasks/`, `deploy_instructions.md`) describe the MVP only. |

**Why Season 0 leaves MUD.** In FHEVM, access to an encrypted value is granted to a contract address. A MUD
System is upgraded by registering a new address, which would lose access to every encrypted value the old one
stored. And the namespace owner can rewrite any table, so whoever deploys the World could replace a crystal's level
with another encrypted value. Both break invariant 4 of `RULES.md`. A single immutable contract keeps that promise
simple to state and easy to check.

## 2. The Garden contract

- **Immutable.** No owner, no admin, no proxy, no pause, no setter, no `selfdestruct`, no `delegatecall`. Every
  parameter in `RULES.md` §12 is a constructor argument stored as an `immutable`. A fix is a new deployment.
- **One contract holds every encrypted value.** If `Garden` exceeds the 24,576-byte limit, move the ERC-721 into a
  `CrystalToken` deployed by `Garden`'s constructor. The token holds no secrets and calls back into `Garden` on
  every transfer. Do not split the game logic itself across contracts.
- **ERC-721** comes from OpenZeppelin. Every function that sends ETH is `nonReentrant`.
- **Configuration.** `Garden` inherits `ZamaEthereumConfig`, which supplies the FHEVM addresses for Sepolia and
  mainnet. Never hard-code a protocol address.
- **What Garden trusts.** Zama's protocol: its host contracts on Sepolia (the ACL, the FHE executor, the input
  verifier, the HCU limiter and the KMS verifier), all upgradeable proxies, and the coprocessors, the Gateway and the
  threshold network behind them.
  - Zama can pause the ACL or put an address on its deny list. While the ACL is paused, or Garden is denied, every call
    that computes on an encrypted value reverts: `forge`, `shatter`, `attune`, the Arena, `closeSeason` and transfers.
    Only `publish`, approvals and views, which compute on nothing, still run, and no charge comes back until Zama lifts
    it. A denied player blocks nothing: Garden can still grant to it.
  - Zama can lower the HCU caps. A close needs 4,773,000 per transaction and 1,728,000 deep, a join 2,045,096 and
    906,000, a shatter 295,000 (§2.6).
  - The ACL decides who may decrypt what, and the coprocessors and the Gateway carry its grants to the threshold
    network, which holds the keys. Whoever can upgrade or run them is trusted with the secrets too.

  `RULES.md` §3 assumes the protocol runs as it is (T08's review, F2).

### 2.1 State

Per crystal (`tokenId`):

| Field | Type | Who can read it |
|---|---|---|
| `element` | `euint8`: 0 = Fire, 1 = Earth, 2 = Water | The owner, and past owners |
| `level` | `euint8`, from 1 to `MAX_LEVEL` | The owner |
| `mana` | `euint64`, whole MANA | The owner |
| `lastAccrual` | `uint64` timestamp | Everyone |
| `openLobby` | lobby id, 0 when none | Everyone |
| `wins`, `losses` | `uint32`, lifetime, kept after the crystal is shattered | Everyone |

- **Per lobby:** the creator's crystal, `stake` (`uint64`), `openedAt`, `creatorPaid` (`ebool`) and a status: open,
  cancelled or fought.
- **Per duel:** both crystals, the stake, its season, `creatorWins` (`ebool`, publicly decryptable) and a
  `published` flag.
- **Per season:** `pot` (`euint64`), wins and losses per crystal, the id of each crystal's latest counted win, the
  top three and a `closed` flag. Seasons are numbered from 1, and season 1 starts at the deployment. Closing a season
  pays out its pot and empties it.
- **Choices used:** every input handle `attune` has accepted (§2.2, Attune).

The contract's ETH balance always equals `CHARGE × live crystals`. `forge` is the only call that takes ETH: `Garden`
has no `receive` or `fallback`. ETH that arrives without a call would sit on top, and nothing would ever move it. It
can come from another contract's `selfdestruct`, from a block reward or withdrawal credited to the address, or from a
transfer before deployment.

### 2.2 Encrypted logic (normative)

Names follow `@fhevm/solidity` 0.13.4; check the installed `FHE.sol` before writing a call. After every operation,
call `FHE.allowThis` on each new handle that is stored, and `FHE.allow(handle, owner)` on each one the owner may
read.

**Handles.** The protocol derives a handle from its operation, its operands and the block, not from the contract or
the caller.
- So whoever is allowed on every operand of an operation can recompute its result in the same block, through a
  contract of their own, and grant it to anyone. A trivial encryption has no encrypted operand, so anyone can
  recompute it.
- Granting a handle to the contract and the owner alone is therefore not enough. Nobody else may be able to
  recompute it either.

Garden keeps to this in three places:
- **A crystal's handles descend from its own random draw**, which only Garden ever holds. With `asEuint8(1)` and
  `asEuint64(0)`, every crystal forged in a block would share its level and MANA handles. Any contract could also
  make the same handles and grant them to anyone.
- **Every pot starts from `GARDEN_ZERO`**, an encrypted zero that only Garden holds, drawn at construction as
  `and(randEuint64(), 0)`. For an empty pot `FHE.add` would use an encrypted plaintext 0, and a shatterer, who holds
  the crystal's MANA handle, could recompute the season's first pot.
- **A transfer seals the crystal again with `GARDEN_ZERO`** (Transfer, below).

Every later stored handle combines a crystal's own handles with public scalars, encrypted inputs, other crystals'
handles or `GARDEN_ZERO`. So nobody but Garden and the crystal's owner can recompute it. The element is the exception,
because past owners keep it under the rules.

The Arena keeps to the same line:
- **`creatorPaid`** is granted to Garden alone. The creator can recompute it in the opening block, from its own MANA and
  the public stake, and learns only whether it paid, which it knew.
- **A duel's outcome and both new balances** descend from the coin, which only Garden draws on every join. Nobody can
  recompute them, not even an owner of both crystals. A publicly decryptable handle can be decrypted by anyone, but
  only Garden may compute on it.

**Accrual.** Plaintext, and run first in every call that changes a crystal's balance or moves MANA out of it. A transfer
seals the balance again without changing it, so it leaves the accrual for the crystal's next action (Transfer, below).
`SECONDS_PER_MANA` is `1 days / MANA_PER_DAY`; the constructor requires the division to be exact.

```
units        = (block.timestamp - lastAccrual) / SECONDS_PER_MANA
lastAccrual += units * SECONDS_PER_MANA          // the remainder waits for the next call
mana         = add(mana, units)
```

Garden stores the credit at once and keeps it for itself (`allowThis`). The call then grants the owner the balance it
ends with.
- A call that reads `mana` after accruing, or accrues twice, still finds the credit.
- A call that forgets the owner's grant cannot lock the crystal. The next action, or a shatter, still computes on the
  stored balance, and the charge still comes back.

**Forge** — payable, `msg.value == CHARGE`.

```
draw    = randEuint16()
element = asEuint8(rem(draw, 3))                  // 65,536 mod 3 = 1: a bias of one part in 65,536
zero    = and(draw, 0)                            // beside rem, so it adds nothing to the depth
level   = asEuint8(or(zero, 1))                   // level 1 and no MANA are public facts, but their handles
mana    = asEuint64(zero)                         // come from the draw (Handles, above)
```

**Attune** `(tokenId, externalEbool rise, bytes proof)` — owner only, with a proof that is not empty and an input
that has not been used before. Accrue first.

```
r     = fromExternal(rise, proof)
cost  = mul(asEuint64(mul(level, level)), LEVEL_COST)   // level ≤ MAX_LEVEL ≤ 15, so level² fits in euint8
doIt  = and(and(r, lt(level, MAX_LEVEL)), ge(mana, cost))  // the MANA check waits on the cost, so it comes last
level = select(doIt, add(level, 1), level)
spent = select(doIt, cost, asEuint64(0))
mana  = sub(mana, spent)
pot[currentSeason] = add(pot[currentSeason], spent)    // an empty pot starts from GARDEN_ZERO
```

- **The proof.** With an empty proof, `fromExternal` turns the zero handle into an encrypted plaintext `false`, a hold
  that anyone reads in the calldata. It also takes any `ebool` that the caller and Garden are allowed on, whose value
  can be public too, such as a trivial encryption. Garden refuses an empty proof, so every choice it accepts was
  encrypted for Garden and for the owner, who submits it.
- **Once per input.** The input's handle sits in the calldata. Used twice, it would show everyone that two
  attunements made the same choice. Garden records every handle it accepts and refuses it a second time, so each
  attunement takes a fresh encryption. Both checks read only public data.
- **New handles every time.** On a hold or a refused rise, `spent` is an encrypted 0, so the level, the MANA and the
  pot get new handles whatever happened. An unchanged handle would tell everyone that nothing had changed.
- **Who can recompute.** Importing the input leaves the caller allowed on `r` until the transaction ends. A contract
  that owns a crystal can therefore recompute the new level and MANA in that transaction, and they are its own. It
  cannot recompute the pot, because it never holds the pot that `spent` was added to, nor `GARDEN_ZERO` when the pot
  is empty.

**Open a lobby** `(tokenId, uint64 stake)` — owner only, the crystal not already waiting, and
`MIN_STAKE <= stake <= MAX_STAKE` (`RULES.md` §7). The stake and its bounds are public, so the check reveals nothing.

```
paid = ge(mana, stake)
mana = sub(mana, select(paid, asEuint64(stake), asEuint64(0)))
lobby.creatorPaid = paid
```

**Cancel** — the creator, from `LOBBY_TIMEOUT` after opening, if nobody joined. Accrue, then
`mana = add(mana, select(creatorPaid, stake, 0))`, and unlock the crystal. A lobby does not expire: until its creator
cancels it, a challenger can still join.

**Join** `(lobbyId, tokenId)` — the owner of a different crystal that is not waiting. The duel is fought here.
Close the lobby and unlock the creator's crystal first, before any encrypted operation. `A` is the creator's crystal
and `B` the challenger's; accrue both first.

```
same    = eq(eA, eB)
aBeatsB = eq(eB, rem(add(eA, 1), 3))              // Fire > Earth > Water > Fire
coin    = randEbool()                             // drawn every time: nothing branches on the inputs
mirror  = select(eq(lA, lB), coin, gt(lA, lB))
aWins   = select(same, mirror, aBeatsB)           // elements and levels alone: MANA never wins a duel
both    = and(paidA, ge(manaB, stake))            // the stake moves only if both crystals covered it
moved   = select(both, stake, 0)
manaA   = add(manaA, select(both, select(aWins, 2 × stake, 0), select(paidA, stake, 0)))
manaB   = select(aWins, sub(manaB, moved), add(manaB, moved))
duel.creatorWins = makePubliclyDecryptable(aWins)
```

`RULES.md` §7 as amended in #12: the outcome reads no payment, and the stake changes hands only when both crystals
covered it.
- **A** put up its stake at opening if it covered it (`paidA`). When both covered, A gets both stakes if it won and
  nothing if it lost. Otherwise it gets back what it put up: its stake, or nothing if it could not cover it.
- **B** puts up its stake and settles it in the same call, so its balance moves only by `moved`. The `sub` cannot
  wrap: `moved` is nonzero only if B covered the stake.
- **Whether the stakes moved** is never stored or granted. Every line runs whatever the payments were, so the duel
  itself shows nobody outside it. Each player sees it in its own balance (`RULES.md` §9). Public history can still
  settle it when it settles whether each side could cover the stake. A crystal forged too recently to have earned
  the stake cannot, and one that has never attuned has a balance others can often work out (`RULES.md` §5).

The duel records the season in progress, which it counts for if published within `SEASON_CLOSE_DELAY` of that
season's end (*Publish*, below).

**Publish** `(duelId, bool creatorWon, bytes proof)` — anyone, once per duel.

```
checkSignatures([duel.creatorWins], abi.encode(creatorWon), proof)
```

Check only the stored handle, never one the caller passes. Set `published` before the check, which reverts the whole
call if it fails. Then update both lifetime records, also for a crystal shattered since the duel. If the result comes
within `SEASON_CLOSE_DELAY` of the end of the duel's season (`block.timestamp < seasonEnd + SEASON_CLOSE_DELAY`, the
season in progress included), also count its win and loss for that season and place the winner in the top three.
Later, it counts only in the records, whether or not anyone has closed the season (`RULES.md` §8 as amended in #15).
A season can be closed only from that same moment, so a result that counts always comes before any close: the
ranking is final once the season can be closed, whoever closes it and whenever. `publish` does not read `closed`.

The ranking key is the season's wins, then the latest counted win's duel id, lower first. The latest counted win is
the highest duel id among the crystal's counted wins, not the one published last. Duel ids grow as duels are fought,
so this is "reached the score first" in `RULES.md` §8, whatever order results are published in.
- **No ties.** Each duel has one winner, so no two crystals share their latest counted win.
- **Who is ranked.** A crystal with no win counted is not ranked, so a season can end with empty places. A shattered
  crystal keeps its place.
- **Insertion is exact.** A crystal's key changes only when it wins, and then it improves. So the winner moves up past
  every crystal it is now ahead of, coming in through the first empty place or in place of the third, and the top
  three stay exact without scanning every crystal.
- **No tie-break on losses.** It would break insertion: a ranked crystal that lost could fall below one nobody tracks.

**Close a season** `(season)` — anyone, once, from `SEASON_CLOSE_DELAY` after the season ends, when its ranking has
become final (*Publish*, above). Mark the season closed and empty its pot before any encrypted operation. Nothing adds
to a past season's pot, so the pot read then is all there is.

```
rest = pot                                        // from GARDEN_ZERO if nobody paid into it
for each of the top three that still exists:
    share = div(mul(pot, pct), 100)
    mana  = add(accrue(mana), share)              // accrual first, as in every call that changes a balance
    rest  = sub(rest, share)
pot[currentSeason] = add(pot[currentSeason], rest)
```

- **The rest.** The shares of empty places and shattered crystals stay in `rest`, with what rounding leaves. It goes
  to the season in progress, which cannot be closed yet, rather than to `season + 1`, which may already be closed if
  this call comes late.
- **What the timing still decides.** The ranking is final before any close, so whoever closes pays the same places the
  same shares. Two things depend on when the close comes: which season in progress receives `rest`, and whether a
  winner is still alive to take its share. A winner's owner who shatters it before the close leaves its share in
  `rest`.
- **No wrap.** `pot × pct` fits in 64 bits while the pot holds less than 2^64 / 100 MANA. A pot holds at most the
  MANA ever accrued: at one MANA a second, the fastest rate the constructor allows, a million crystals would take
  5,800 years to accrue that much. The shares are floors of fractions that add up to one, so together they never
  exceed the pot, and `rest` never wraps.
- **Never decrypted.** The pot is not revealed, and neither are the shares. Each winner can still work out the pot
  from its own share, because the split is fixed; `RULES.md` §8 accepts this. Shares round down, so it knows the pot
  to within a few MANA: the first place to within one, the third to within four.
- **Who can recompute.** Every share descends from the closed season's pot, which only Garden holds. So nobody else
  can recompute a winner's new balance or the new pot. Each winner's new balance is granted to Garden and its owner,
  the new pot to Garden alone, and the shares and `rest` to nobody.
- **Branches.** Only on public data: which places are filled, and whether their crystals still exist. A close with
  fewer winners runs fewer operations, and one with a full pot looks the same from outside as one with an empty pot.

**Shatter** `(tokenId)` — owner only, the crystal not waiting in a lobby. Accrue, add the crystal's MANA to the
current season's pot (an empty pot starts from `GARDEN_ZERO`), burn the token, and send `CHARGE` to the owner last.

**Transfer** — the ERC-721 `_update` hook, which every mint, burn and transfer passes through. Revert with
`CrystalWaiting` if the crystal is waiting in a lobby. Only a transfer can meet one: `forge` mints a crystal before it
can wait, and `shatter` refuses a waiting crystal and clears it before burning it. Revert with `ERC721InvalidReceiver`
if the crystal would go to Garden itself, which could never shatter it, so its charge would never come back
(`RULES.md` §3, invariant 1); `safeTransferFrom` refuses Garden with the same error anyway, since Garden takes no
ERC-721. Then the ERC-721 checks the caller's approval and moves the token. Only after that, on a transfer between two
accounts (not a mint or a burn), seal the crystal again for the new owner:

```
level = or(level, asEuint8(GARDEN_ZERO))
mana  = or(mana, GARDEN_ZERO)
```

- **New handles, same values.** Call `allowThis` and `allow(newOwner)` on both, and `allow(newOwner)` on `element`,
  which keeps its handle: every previous owner keeps knowing it (`RULES.md` §4).
- **A zero only Garden holds.** A plaintext zero would not do, nor any zero anyone can encrypt, nor one made from a
  handle the previous owner holds, such as `and(level, 0)` or `and(element, 0)`. She still holds the old handles and the
  element, so she could recompute any of these in the transfer's block, then the new handles, and grant them to herself.
  She is not allowed on `GARDEN_ZERO`, which descends from a random draw, nor on its cast, which only Garden holds, and
  only for the transaction.
- **`or`, not `add`.** Both keep the value, and `or` costs a quarter as much (§2.6).
- **No accrual.** The reseal leaves the balance as it is. So the MANA accrued since `lastAccrual` stays pending, in
  public, and goes with the crystal: the new owner is credited it at the crystal's next action.
- **To oneself.** A transfer to the same account is sealed again too. It loses nothing, and keeps the condition simple.
- **The receiver.** `safeTransferFrom` calls the receiver after the hook, so a contract that takes a crystal can already
  use its level and MANA when it is called.
- **The test.** `Privacy.t.sol` shows that the previous owner cannot decrypt the new handles. A contract of hers
  recomputes the reseal in the transfer's block with the zeros anyone can make, and gets other handles. Walked back
  through the executor's events, each new handle descends from a handle she can neither use nor make again, so no other
  way would work either. Another test shows that `GARDEN_ZERO` is granted to Garden alone, not to its deployer.

### 2.3 Rules for every change

1. Encrypted values never steer control flow: no `if`, `require` or `revert` reads one. Compute both sides and
   choose with `FHE.select`.
2. No event field, revert reason or public storage write depends on a secret. Events carry public data only (§2.5).
3. A plaintext becomes encrypted (`asEuintXX`) only when its value is public anyway: constants, stakes, accrual.
4. Only duel outcomes are ever revealed, and only through the publish flow in §2.2.
5. Access to an encrypted value is granted to the contract itself and to the crystal's current owner, and to
   nobody else: not the deployer, not a builder, not the keeper. Nor may anyone else be able to recompute a stored
   handle and grant it to themselves (§2.2, Handles).
6. Checks-effects-interactions, and `nonReentrant` around ETH transfers.
7. Every external function's HCU is measured in a test with `lastHCU()`: the transaction total (cap 20,000,000)
   and the depth (cap 5,000,000). Keep each below half of its cap and record the numbers in §2.6.
8. A rule of the game changes in `RULES.md` first.

### 2.4 Public API

`forge()`, `shatter(tokenId)`, `attune(tokenId, rise, proof)`, `openLobby(tokenId, stake)`, `cancelLobby(lobbyId)`,
`joinLobby(lobbyId, tokenId)`, `publish(duelId, creatorWon, proof)`, `closeSeason(season)`. Views return a crystal's
public fields and its handles (so the owner can request decryption), open lobbies and pending duels with
pagination, the current season, and a season's ranking. Until the Sepolia deployment (T09), names and views may be
refined, and every change is recorded here. After it, changing the API means a new deployment: stop and ask.

Refined so far:

- **T03.**
  - **Construction.** The constructor takes one `Params` struct, and each later task adds its parameters to it. They
    are readable as `CHARGE`, `MANA_PER_DAY`, `SECONDS_PER_MANA` and `SEASON_LENGTH`, and `GENESIS` is the deployment
    time.
  - **The token.** It is named "Atlantysm Crystal", with the symbol `CRYSTAL`. `forge()` returns the new token id.
    Ids start at 1 and are never reused.
  - **Views.**
    - `crystalOf(tokenId)` returns the owner, the three handles, `lastAccrual` and `pendingMana`, the MANA accrued
      since `lastAccrual` and not yet credited. The balance as of now is the decrypted `mana` plus `pendingMana`.
    - `crystalsOf(owner, cursor, count)` returns an owner's crystals among `count` ids from `cursor`, and the next
      cursor (0 at the end), so the app can list a player's crystals without an indexer. Like `balanceOf`, it
      reverts for the zero address.
    - `totalSupply()` is the number of live crystals, and `lastTokenId()` the id of the latest one forged.
    - `currentSeason()`.
    - `potOf(season)` is the handle of a season's pot, which nobody can decrypt.
- **T04.**
  - **Construction.** `Params` gains `levelCost` and `maxLevel`, readable as `LEVEL_COST` and `MAX_LEVEL`. The
    constructor refuses a zero cost, a maximum below 2 or above 15 (the level is squared in a `euint8`), and a cost
    whose highest value, `levelCost × maxLevel²`, does not fit in 64 bits.
  - **`attune`** reverts with `MissingProof` when the proof is empty, and with `ChoiceReused` when the input was
    already used (§2.2).
- **T05.**
  - **Construction.** `Params` gains `minStake`, `maxStake` and `lobbyTimeout`, readable as `MIN_STAKE`, `MAX_STAKE`
    and `LOBBY_TIMEOUT`. The constructor refuses:
    - a zero minimum stake;
    - a minimum above the maximum;
    - a maximum above `type(uint64).max / 2`, since a duel's winner takes the public `2 × stake`, encrypted as a
      `euint64`;
    - a lobby timeout longer than a season, since a crystal waiting in a lobby nobody joins cannot be shattered before
      the timeout. A deployment with a short season (T09) needs a timeout as short. A zero timeout is allowed: the
      creator may cancel at once.
  - **The Arena.** `openLobby` returns the new lobby id and `joinLobby` the new duel id. Both start at 1 and are
    never reused. The creator can join its own lobby with another crystal (`RULES.md` §8 accepts it in Season 0).
  - **Reverts.** `StakeOutOfBounds`; `CrystalWaiting` when a waiting crystal opens a lobby, joins one (its own
    included), is shattered or is transferred; `LobbyNotOpen` when the lobby to join or cancel is not open, or was
    never opened; `TooEarlyToCancel`; `NotOwner`; `UnknownDuel`; `AlreadyPublished`.
  - **Records** sit in their own mapping, which `shatter` leaves alone, so a shattered crystal keeps its record and
    a duel published after a shatter still counts.
  - **Views.**
    - `crystalOf` also returns `openLobby`, `wins` and `losses`.
    - `recordOf(tokenId)` returns the wins and losses, for shattered crystals too.
    - `lobbyOf(lobbyId)` returns the crystal, the stake, `openedAt`, the status (`None`, `Open`, `Cancelled`,
      `Fought`) and the `creatorPaid` handle, granted to Garden alone (§2.2, Handles).
    - `duelOf(duelId)` returns both crystals, the season, the stake, `published` and the `creatorWins` handle.
    - `openLobbies(cursor, count)` and `pendingDuels(cursor, count)` page by id like `crystalsOf`.
    - `lastLobbyId()` and `lastDuelId()`.
- **T06.**
  - **Construction.** `Params` gains `seasonCloseDelay` and `prizeShares` (percent, first place first), readable as
    `SEASON_CLOSE_DELAY`, `FIRST_SHARE`, `SECOND_SHARE` and `THIRD_SHARE`. The constructor refuses:
    - shares that do not add up to 100. The centre goes to the top three in full, and past 100 a close would pay out
      more than the pot holds;
    - a place that takes more than the one above it;
    - a close delay longer than a season, which would hold a prize back past the end of the next season.

    A zero delay is accepted, but then a result counts only if it comes before the season ends, and a season's last
    duels cannot be decrypted and published by then: they count only in the records. A deployment needs a delay that
    covers both (T09).
  - **Seasons.** `closeSeason(season)` emits `SeasonClosed`. It reverts with:
    - `UnknownSeason` for season 0;
    - `TooEarlyToClose` for the season in progress, a later one, or one that ended less than `SEASON_CLOSE_DELAY` ago.
      The check subtracts, so no season number can overflow;
    - `AlreadyClosed`.
  - **Views.**
    - `rankingOf(season)` returns the top three, best first, their wins in the season, and whether the season is
      closed. An empty place is 0. A crystal shattered since keeps its place; whether its share was paid shows only
      in whether its `Shattered` event came before `SeasonClosed`.
    - `scoreOf(season, tokenId)` returns a crystal's wins and losses counted in the season, and `lastWin`, the id of
      the latest duel among those wins, which breaks ties.
    - `potOf(season)` returns 0 again once the season is closed.
- **T07.**
  - **Transfers.** `transferFrom` and both `safeTransferFrom` work as for any ERC-721, by the owner, an approved account
    or an operator, and seal the crystal again for the new owner (§2.2). A waiting crystal still reverts with
    `CrystalWaiting`, and a transfer to Garden itself with `ERC721InvalidReceiver`. `TransfersNotOpen`, which refused
    every transfer until the reseal existed, is gone.
  - **Views.** `crystalOf` returns new level and MANA handles after a transfer, and the same element handle. A transfer
    leaves `lastAccrual` and `pendingMana` as they were.

### 2.5 Events

`Forged(tokenId, owner)`, `Shattered(tokenId)`, `Attuned(tokenId)`, `LobbyOpened(lobbyId, tokenId, stake)`,
`LobbyCancelled(lobbyId)`, `DuelFought(duelId, lobbyId, creatorCrystal, challengerCrystal, season)`,
`DuelPublished(duelId, winner, loser)`, `SeasonClosed(season, first, second, third)`. `Forged` indexes the token id
and the owner, and `Shattered` and `Attuned` the token id, so the app can filter them. `LobbyOpened` indexes the
lobby and the token, `LobbyCancelled` the lobby, `DuelFought` the duel and both crystals, `DuelPublished` the
duel, the winner and the loser, and `SeasonClosed` the season. `SeasonClosed` gives 0 for an empty place, and lists a
crystal shattered before the close in its place, although its share stayed in the centre. It carries neither the pot
nor the shares. `publish` also emits the library's `PublicDecryptionVerified` from Garden, with the
outcome's handle and value, which are public. A transfer emits only the ERC-721 `Transfer`.

### 2.6 HCU budget

Filled in by T02 and kept current. Each number is `lastHCU()` for a single call whose inputs were made in `setUp`.
A forge test is one transaction, so within it a handle carries the depth of the calls that made it and transient
grants survive; `setUp` runs as a transaction of its own, like an earlier transaction on chain. Since T06, `setUp`
builds more than one transaction may hold, so it lifts the caps. The meter still runs, and every test compares its one
call with half of each cap, which is stricter than the cap itself. Each test also pins its row of the table, so a
change that costs more or less fails until the table follows. The numbers are the test stack's. Sepolia's own HCULimit
counts the same per transaction, for the deployment and for every call the fork test makes (§6).

| Function | HCU per transaction | Depth |
|---|---|---|
| `forge` | 664,096 | 603,032 |
| `shatter` | 295,000 | 295,000 |
| `attune` | 1,420,064 | 909,032 |
| `openLobby` | 466,064 | 466,000 |
| `cancelLobby` | 350,064 | 295,000 |
| `joinLobby` | 2,045,096 | 906,000 |
| `publish` | 0 | 0 |
| `closeSeason` | 4,773,000 | 1,728,000 |
| `transferFrom`, both `safeTransferFrom` | 64,032 | 34,000 |
| `approve`, `setApprovalForAll` | 0 | 0 |

Every external function that can change state is measured on `Garden` (`packages/garden/test/Hcu.t.sol`). Deploying
costs 58,000 HCU, for `GARDEN_ZERO`.
- **`forge`.** Most of it is the element: `randEuint16` costs 23,000, the scalar `rem` on `euint16` 580,000, and
  the cast to `euint8` 32. The zero for the level and MANA is the scalar `and` and `or` on `euint16` (61,000
  together) plus two casts of 32. It runs beside the `rem`, so it adds nothing to the depth.
- **`shatter`.** It makes two additions in a chain: the accrual's scalar `add` (133,000), then the `add` into the pot
  (162,000). An empty pot starts from `GARDEN_ZERO`, so a season's first shatter costs the same as the others.
- **`attune`.** The longest chain is the cost, then the decision, then the payment:
  - the cost: `mul` on `euint8` (150,000), a cast (32), and the scalar `mul` on `euint64` (365,000), the most
    expensive operation;
  - then `ge` (152,000), one `and` (25,000) and `select` (55,000);
  - then the `sub` from the MANA or the `add` into the pot (162,000 each).

  Beside it run the accrual (133,000), `lt` (52,000), the other `and`, and the level's scalar `add` (84,000) and
  `select`. A rise, a refused rise and a hold run the same operations, at the same cost.

- **`openLobby`.** One chain: the accrual's scalar `add` (133,000), the scalar `ge` (116,000), `select` (55,000) and
  the `sub` (162,000), plus two trivial encryptions of 32.
- **`cancelLobby`.** The accrual (133,000), then the `add` of the refund (162,000). The refund's `select` (55,000)
  runs beside the accrual.
- **`joinLobby`.** The triangle's scalar `rem` is the most expensive operation, 440,000 HCU, and it lies on the
  longest chain: `add`, `rem`, `eq`, three `select` (the outcome, the winner's share, both or the refund), then the
  payout `add`.
  - A duel whose stakes stay runs the same operations at the same cost (`Arena.t.sol`).
  - Joining with the forfeit of the T02 spike cost 2,259,064. Without it:
    - an `and` (25,000) replaces the `xor` (22,000);
    - the outcome takes one `select` fewer (55,000);
    - the two stakes are no longer added together (162,000);
    - the winner's `2 × stake` adds a trivial encryption (32).

    That is 213,968 less, at the same depth.
- **`publish`.** No encrypted operation: checking the KMS signatures costs gas only. Since T06 it also counts the
  result for its season and places the winner in the top three, in plaintext. `Hcu.t.sol` measures both a result
  that counts for its season and one that counts only in the records.
- **`closeSeason`.** Measured with three living winners, the most a close can do. Fewer winners run fewer operations,
  and what the pot holds changes nothing (`Seasons.t.sol`).
  - Each share is a scalar `mul` (365,000) and then a scalar `div` (715,000) on `euint64`: 1,080,000, the longest
    step of the call. It is added to the winner's balance (162,000) after the accrual (133,000), and taken from the
    rest with a `sub` (162,000). Each winner costs 1,537,000, three cost 4,611,000, and the `add` of the rest into the
    season in progress 162,000 more.
  - The longest chain is a share, then the three `sub`s from the rest, then that `add`: 1,728,000.
  - Each share computed in `euint128`, where it could never wrap, would cost 1,921,064 instead of 1,080,000, and the
    depth would come to 2,569,064, over half of the cap.
  - A transaction can hold at most four closes, and each one after the first deepens the chain by 162,000, through
    the pot of the season in progress. The keeper (T17) closes one season per transaction.
  - `FHE.sum` would add the shares for less than two `add`s, but it arrived only in a recent protocol release
    (Zama's changelog). The close keeps to long-supported operations, so that it works on Sepolia.
- **Transfer.** The reseal: for the level, the cast of `GARDEN_ZERO` to `euint8` (32) and the `or` on `euint8`
  (30,000); beside it, for the MANA, the `or` on `euint64` (34,000), which is the depth. `transferFrom` and both
  `safeTransferFrom` run the same hook, and `Hcu.t.sol` measures all three: the receiver's check comes after the hook
  and runs no encrypted operation. What the crystal holds changes nothing.
  - With `add`, as §2.2 first had it, the same reseal would cost 250,032 at a depth of 162,000: 88,000 on `euint8` and
    162,000 on `euint64`.
  - Accruing first would add a scalar `add` (133,000) to the MANA's chain, and change nothing anyone can read.
  - A transaction can hold 312 transfers. A crystal passed from hand to hand within one transaction deepens its chain by
    34,000 at each transfer.
- **Approvals.** `approve` and `setApprovalForAll` change no encrypted value, so they cost no HCU. The account they
  approve is granted nothing until it moves the crystal to itself (`RULES.md` §4).

## 3. Toolchain

- **Solidity:** solc 0.8.24, EVM `cancun`, the optimizer on at 200 runs; Foundry 1.7.1, pinned in CI.
  - Foundry 1.7.1 predates Glamsterdam, which Sepolia has run since 6 October 2026. Its simulations, its anvil and its
    fork tests price gas by the rules before it, so gas on Sepolia is asked of a Sepolia node (§6).
  - Its cache does not count the remappings. After a change to `remappings.txt`, build with `--force`, or an
    artifact older than the change will not match what is deployed (§6).
  - Every FHE call inlines its checks. At T08, as at T07, `Garden` is 19,506 bytes with the optimizer, of the 24,576
    allowed, so 5,070 are left; its initcode is 23,298 of 49,152. Without the optimizer it would be 32,155 and could not
    be deployed, so the optimizer is not optional. At T06 the two figures were 19,262 and 31,805, at T05 16,662 and
    27,824, and at T04 11,442 and 19,632.
  - Verification on Etherscan (T09) must use the same settings.
- **Contract packages:** `@fhevm/solidity` ^0.13.4, `encrypted-types` ^0.0.4 (which `FHE.sol` imports, so every
  contract needs it to compile) and `@openzeppelin/contracts` ^5.
- **Test packages:** `@fhevm/forge` ^0.13.1 (tests inherit `TestFhevm`) and `forge-std` v1.11.0, the tag that
  README installs, remapped exactly as `forge-std/`. Follow the `@fhevm/forge` README for the installed version, and
  do not mix it with the older standalone `forge-fhevm` template.
- **Scripts:** the TypeScript in `packages/garden/script` runs on `tsx` with viem ^2.58 and `@zama-fhe/sdk` ^3.8.0
  (3.9.0 installed), as the SDK's `node-viem` example does, and reads Garden's ABI from the build.
  - It is checked with the workspace's TypeScript 5.4.2 and `@types/node` 20, not with the 7.0.2 of that example. A
    second TypeScript in the workspace becomes the peer that pnpm gives the frozen MVP's dependencies.
  - `@fhevm/host-contracts-cleartext` ^0.13.0 is Zama's cleartext stack for a node (§6). The stack that `@fhevm/forge`
    deploys for the tests calls Forge's cheatcodes, so it runs only inside a Forge test. Both are generation 0.13.
- **Client:** `packages/app`, started in T10 from the official `react-wagmi` example at `v3.9.0`, the tag of the SDK
  the scripts install. Never import `@fhevm/sdk` (the SDK's internal backend) or `@zama-fhe/relayer-sdk`
  (deprecated).
  - `@zama-fhe/sdk` and `@zama-fhe/react-sdk` are pinned together at 3.9.0. The react SDK asks for its own version of
    the SDK (3.9.2 asks for ^3.9.2), so the two move together, and the scripts with them.
  - The example is a Next.js 16 app on React 19, wagmi 3 and TypeScript 7.0.2. The app keeps Vite (§1) and the versions
    the lockfile already holds: React 18.3.1, wagmi 2.16.5, TanStack Query 5.101.4, Vite 4.5.14, viem 2.58.8 as in the
    scripts, and TypeScript 5.4.2 for the same reason as theirs. From the example it takes the providers (wagmi, TanStack
    Query, and `ZamaProvider` with the SDK's wagmi adapter and `web()`), the injected connector and the screens of the
    connection. The wagmi adapter runs on wagmi 2: it takes `getAccount` and `watchAccount` where wagmi 3 has
    `getConnection` and `watchConnection`.
  - The example sends the relayer's traffic through a server of its own, to keep mainnet's API keys off the page.
    Sepolia's relayer needs no key and answers pages from any origin, so the app calls it directly. Mainnet will need
    the proxy back.
  - No `<StrictMode>`: `ZamaProvider` 3.9.0 disposes its SDK when React unmounts it, and in development StrictMode
    unmounts and mounts every component once. The SDK then never subscribes to the wallet again, and would keep a
    previous account's permits and decrypted values (§4).
  - **The lockfile.** On its own, pnpm 9.1.0 rewrites or removes 34 of its lines when the app is added. Whatever reaches the frozen
    MVP's wallet SDKs makes pnpm resolve their own `viem` again, and it now takes 2.58.8, which T09 brought in, where
    the MVP's install took 2.35.1. Wagmi reaches them, and so does the react SDK without it: pnpm links its optional
    `wagmi` peer to the one already in the workspace. T10's lockfile keeps every line that was there and adds the app's
    entries. pnpm takes it as up to date ("Lockfile is up to date, resolution step is skipped"), with or without
    `--frozen-lockfile`, and leaves it as it is. A later change that makes pnpm resolve those packages again will bring
    the same 34 lines back.
- **Runtime:** Node 24 for the whole workspace from T01 (Node 20 reached end of life in April 2026), pnpm 9 from
  `packageManager`. CI and Vercel take the version from `.nvmrc` and the root `engines`. The frozen MVP keeps two
  leftovers:
  - Its MUD indexer asks for `better-sqlite3` 8, which does not build on Node 24, so the root `pnpm.overrides` lifts
    8 to 12. Version 12 refuses the async transactions of MUD's drizzle-orm 0.28.6, so the explorer of `pnpm dev`
    crashes on its first block. Nothing else needs it: the MVP client syncs over RPC, and build and tests never load
    it. No version both ships Node 24 binaries and accepts those transactions, and Alessio chose this over a patch. A
    global pnpm 11 warns that it ignores the `pnpm` field of `package.json`, then hands over to the pinned 9.1.0,
    which reads it, so the override stays in `package.json` while the workspace is on pnpm 9.
  - `@types/node` stays at 20, because version 24 needs a newer TypeScript than the 5.4.2 the MVP pins.
- **Relayer:** the Sepolia relayer is open and needs no API key. Mainnet needs one; that is a later problem.
- **Reference:** Zama's agent skills (`zama-ai/skills`), enabled for the repository in `.claude/settings.json`.

## 4. Client

- **Pages**, in Italian, each at a path of its own: the player's crystals (`/cristalli`), where La Forgia and the
  Santuario share one page (T12, T13), L'Arena (`/arena`, T14) and Classifica (`/classifica`, T15). The home view is
  the Monolith: live crystals, charges held, the current season and its countdown.
  - **The Monolith's figures** (T15). The live crystals are `totalSupply()`, beside how many were ever forged
    (`lastTokenId()`), read every minute and from a forge's or a shatter's block on. The charges held are `CHARGE`
    times the live crystals, which is what Garden holds for them (§2.1), not its balance: ETH that arrived without a
    call belongs to no crystal. The season and its countdown come from Garden's calendar and the chain's time (below,
    "The Classifica"). All of it is public, and shown to a visitor without a wallet.
  - The router is the app's own few lines (`src/router.tsx`): a library would make pnpm resolve the frozen MVP's
    packages again (§3, the lockfile). Vite answers every path with the page in development and preview; Vercel answers
    each page's path through a rewrite to `index.html` (below, "On Vercel").
- **Visual identity** (T11): [`DESIGN.md`](DESIGN.md). Every page takes its colours, type and spacing from the tokens
  in `packages/app/src/styles/tokens.css`, draws crystals with `Crystal` (sealed until the player decrypts one) and
  writes elements with `ElementTag`. The fonts are served by the app itself, not by a CDN.
- **Secrets on request.** A player's element, level and MANA are decrypted on a click, after the wallet signs a
  permit, never on page load. Everything decrypted is cleared when the account or chain changes.
  - **The permit.** `Decifra` asks for one only when none covers Garden (`sdk.permits.hasPermit`, then
    `grantPermit`): an EIP-712 signature, not a transaction, for every crystal of the account. It lasts a day
    (`permitTTL`), where the SDK's default is thirty: the transport key it goes with sits in IndexedDB unencrypted. The
    SDK wipes the previous account's key and permits when the account changes or disconnects, and keeps them across a
    change of chain.
  - **What is decrypted** lives in memory only (`src/secrets.tsx`), kept by handle under the account, the chain and
    Garden it was decrypted for; the page shows only those of the current ones, and drops them all when any changes.
    The page that holds them is keyed by account and chain too, so a card's own state (what an attunement did) goes
    with it. A reload forgets everything.
  - **A decryption belongs to the click that asked for it.** It takes the wallet's session when the player clicks, and
    stops before its next step once the wallet has changed, even back to the same account: it never asks a permit of
    another account, nor shows what it read on a card nobody clicked. Cards that ask at once share one permit prompt.
  - **The SDK's own cache.** The SDK keeps every value it decrypts in the storage of its permits, IndexedDB in a
    browser, so a crystal's MANA would stay on disk across reloads. The app gives it a storage that sends those keys
    (`zama:decrypt…`) to memory (`providers.tsx`).
  - **Before decrypting**, the card reads the crystal again: the SDK asks for the permit before it checks the ACL, so a
    crystal sold since the last read would cost a signature for nothing.
  - **New handles.** Garden gives a crystal new handles whenever its level or MANA may have changed, so a value read
    for an old handle is never shown as the current one. A crystal decrypted before is read again on its own in a quiet
    mode, which checks the permit before every attempt and never asks for one, so that no prompt comes unasked: without
    a permit the card offers *Decifra di nuovo*. One prompt the app cannot stop: if the relayer answers that a permit's
    KMS context was revoked, the SDK signs a new one by itself (`recoverPermits`). It happens only when Zama rotates its
    keys.
- **Inputs.** Encrypted inputs are made for `Garden` and the connected account, and sent unchanged with their proof.
  Every attunement takes a fresh one: `attune` refuses an input it has already accepted.
  - The SDK encrypts in a worker. Under `vite dev`, pre-bundling moved the SDK's own `new Worker(new URL(...))` into
    Vite's deps cache, where the worker answered 504, and the SDK encrypted on the page thread, which froze for about
    three seconds. The app now spawns the same worker from its own source (`web({ offloadWorker })`, the SDK's way out
    for Vite), which Vite rewrites in development and emits once in the build.
- **Waiting is a state.** A mined receipt does not mean a result is ready. Every write shows a pending state until
  the new values decrypt, and errors are shown, not swallowed.
  - A write is simulated first through the app's endpoint, so a call Garden refuses fails with Garden's own error,
    in Italian, before the wallet asks anything (`src/garden/write.ts`, `errors.ts`). Then the wallet, the block, and
    a receipt that must say it succeeded. A transaction the wallet cancels or replaces is a failure; one it speeds up
    is the same call. The button that started a write is disabled from the click, so a double click sends one.
  - What a receipt settles is written into the page at once: a crystal forged joins the list, a crystal shattered
    leaves it. Sepolia's public endpoint is load-balanced over nodes a block or two apart, so every later read of what
    a receipt changed (the list, a forged or attuned crystal) is made at the endpoint's head once that head has reached
    the receipt's block, and asked again until it has (`src/garden/reads.ts`). A node behind would still show a new
    crystal as missing, or an attuned one with its old handles, which decrypt to the old values.
  - After an attunement the card reads the crystal from the receipt's block on, then decrypts the new level and MANA.
    Should the read still give the old handles, the card says so, keeps the Santuario disabled, and takes the new
    values from its next read, within a minute. A decryption the relayer cannot answer yet
    (`not_ready_for_decryption`, `not_allowed_on_host_acl`, a 503) is asked again after 5 to 30 seconds, six times,
    with the wait on the page. A refused signature, another chain or a disconnected wallet are never retried.
  - Only the owner learns what an attunement did, from the level before and after: a rise, a rise refused for lack of
    MANA or at the maximum, or a hold. The card says it, and nothing else does.
- **The Arena** (T14) lists the open lobbies, opens one with a crystal of the player's that is not waiting and a stake
  within `MIN_STAKE` and `MAX_STAKE`, cancels the player's own once `LOBBY_TIMEOUT` has passed, and joins another
  player's with one of the player's crystals, after asking which; it offers to join only to a player with a crystal that
  is not waiting. It lists the duels of the crystals the player holds, and every other duel waiting for its result. A
  visitor without a wallet sees the lobbies and the pending duels. A read that fails (Garden's parameters, the chain's
  time, one of the player's crystals) is said once at the top of the page with a way to read it again, rather than
  leaving a card waiting or a list shorter than it is.
  - Nothing in the Arena decrypts a player's secret or asks for a permit. A crystal shows its element there only if the
    account has decrypted it in this session (`secrets.tsx`), on the page of its crystals; every other is sealed. The
    choice of a crystal names what the player has decrypted of it, since the crystal is the move.
  - The results of other players' duels are not listed: Season 0 leaves that feed out (TASKS.md, T14).
- **Publishing.** For a pending duel, the app reads the outcome's handle from `duelOf`, fetches its public decryption
  and the KMS proof through the SDK (`decryptPublicValues`, asked again while the relayer says it is not ready), and
  calls `publish`. Any visitor with a wallet can do it, with no permit and no signature but the transaction's.
  - Before asking the relayer, the SDK reads the ACL at the endpoint's latest block. Right after a join, a node a block
    behind refuses: "Handle … is not allowed for public decryption". SDK 3.9.0 wraps that in an error it does not mark
    retryable, and only the message survives its worker, so the app matches the message and asks again, as it does
    for a value not ready yet (`publicGrantNotSeen`, `secrets.tsx`). A duel the endpoint answers with zeros, not seen yet,
    is read again for a few seconds; one published meanwhile by someone else is said so, without a transaction.
  - A result counts for its season only if published before `SEASON_CLOSE_DELAY` after the season's end (RULES.md §8).
    Next to every pending duel the Arena says until when, rounded down to the minute in the player's time zone, and
    once the chain's time has passed it, that a result published now counts only in the records. The chain's time is
    its latest block's, read every 20 seconds: Garden judges by it, not by the player's clock. The Classifica shows
    the same deadline as a countdown, next to the season's.
- **The Classifica** (T15) shows the season in progress, the seasons that have ended and that nobody has closed, and
  the seasons already closed. Everything on it is public, so a visitor without a wallet sees it, and as in the Arena
  nothing there decrypts a secret or asks for a permit: a crystal shows its element only to an account that has
  decrypted it in this session.
  - **Garden's calendar** (`src/garden/seasons.ts`). Seasons follow one another from the deployment, so the season in
    progress, its end, the deadline for its results and the moment it can be closed are arithmetic on `GENESIS`,
    `SEASON_LENGTH`, `SEASON_CLOSE_DELAY` and the chain's time, with every line drawn where Garden draws it
    (`currentSeason`, `_closable`): a season turns at its end, and can be closed from the first second its results
    stop counting. The page takes all of it from the chain's time, read every 20 seconds, so it turns to the next
    season, and calls a past one closable, when the chain does, without a reload. `scripts/seasons.ts`, in the
    package's test, checks the arithmetic on fixed values.
    - The chain's time never steps back on the page: an answer from a node a block behind the last one read would
      turn a season back, or take a close away, until the next read, so the latest time seen stands.
  - **The season in progress.** Its number, the countdown to its end and the countdown to the deadline for its
    results, each with its moment in the player's time zone; its top three with their wins (`rankingOf`); and the
    wins and losses that count for it of each crystal the player holds (`scoreOf`). A countdown is to the minute and
    rounded down. It is counted from the chain's time as the page last read it, so it is up to a block and 20 seconds
    old, and no page knows the second: the rounding at least never adds to that. It moves when the time is read again.
  - **Ended seasons.** A season whose results still count says until when, and offers nothing: `closeSeason` would
    revert with `TooEarlyToClose`. From then on its ranking is final and its card offers *Chiudi la stagione* to any
    connected wallet. A season no result counted for can be closed too: its centre, if it holds anything, passes to
    the season in progress.
  - **Closing.** The call is simulated, sent with no gas limit, and awaited, like every write (above). Its receipt is
    the authority: the season moves to the past ones at once, and the rankings are read from the receipt's block on,
    as is each crystal of the top three, whose MANA has a new handle if the crystal still exists. The page learns
    nothing of the centre or the shares, nor which ranked crystals still exist, so it promises a share only to those
    that do, and says that the rest of the centre passes to the season in progress. A winner's owner reads its share
    in its crystal's MANA, by decrypting it on the page of its crystals.
  - **A season someone else closes first** is said so. If their close came before the click, Garden refuses the
    simulation (`AlreadyClosed`) and nothing is sent. If it was mined between the simulation and the page's own
    transaction, Garden refuses that one on chain: a receipt carries no reason, so the page reads the season at the
    receipt's block, and finding it closed says the same. A season is closed once and for all, so whatever said so
    stands (`closedSeasons`, `reads.ts`): a later read by a node behind the close is not believed, and the card does
    not come back with its button.
- **Reads** go through view functions. There is no indexer in Season 0.
  - The Arena reads the open lobbies with `openLobbies` and `lobbyOf`, and every duel with `duelOf`, every 20 seconds,
    and from a receipt's block on after the player's own writes, as the crystals are. A publication also reads both
    crystals again from its block, since their records changed, and the rankings and scores, since it may count for
    its season. Without a floor, `lastDuelId` and the duels may come from nodes a block apart, and a duel the later node
    has not seen comes back as zeros: a duel with no season is left out until the next read.
  - The Classifica reads `rankingOf` for every season from the first to the one in progress, every 20 seconds: Garden
    keeps no list of the seasons still to close, so they are found by asking for each, in one multicall on Sepolia.
    It is one list, whichever season is in progress: the rankings read so far stay on the page when a season turns
    and when a read fails, and the new season is read at once. The scores are `scoreOf` for each crystal `crystalsOf`
    gives the player.
  - **A read of several values names its block beside its calls.** `readContracts` passes the block number of its own
    parameters to the multicall, or to each call where the chain has no Multicall3, and ignores one written inside a
    call. Until T15 the Arena's reads of `lobbyOf`, `duelOf` and the lobbies' crystals carried the block inside each
    call, so after a receipt they were still asked at `latest`, and a node behind could show a published duel as
    pending again. The end-to-end test now reads the requests the page sends (§5).
  - **A read that fails is made again, not taken for an answer.** The crystal of an open lobby that Garden says does
    not exist has been shattered, and its lobby is left out. Any other failure, such as a node that does not have the
    block asked for, fails the read of the lobbies, which is tried again while the list stays as it was.
  - The one exception is a published duel's winner, which Garden keeps only in its `DuelPublished` event. The app looks
    for the player's published duels by id with `eth_getLogs`, from the start of the earliest one's season, in ranges of
    10,000 blocks: Sepolia's public endpoint refuses 50,000. The first block is bounded without asking for it, since
    Sepolia makes at most one block per 12-second slot; on a local node the search starts at 0. A result is public and
    never changes, so it is read once, and a result the page published itself comes from its receipt. A result the
    endpoint does not show yet is asked for again every ten seconds, while the others stay on the page.
- **Garden's address** comes from `VITE_GARDEN_ADDRESS`, never from the code: a fix is a new deployment (§2), and
  pointing the app at it changes a setting. For development, `packages/app/.env.example` holds Season 0's Garden, as
  `docs/season0-deployment.md` records it: copy it to `.env`, which git ignores, as in `packages/contracts`. On Vercel
  it is set in the project's settings, for production and the previews (below, "On Vercel"). A page built without it
  says so instead of reading.
  `VITE_SEPOLIA_RPC_URL` can replace the public endpoint of the SDK's Sepolia preset.
- **Garden's ABI** comes from the build. `pnpm --filter app abi` writes it to `packages/app/src/garden/abi.ts` from
  `packages/garden/out`. It is committed, so that a build of the app needs no Foundry, and the package's test fails
  while the file and the build differ.
- **Gas.** No transaction carries a gas limit: viem sends `eth_sendTransaction` without one, and the wallet asks its
  node, which prices Glamsterdam (§6). On Sepolia a `forge` takes 1.77 million gas and a `joinLobby` 2.17 million.
- **The wallet** is the browser's own, `window.ethereum`, through wagmi's injected connector.
  - wagmi 2 restores a saved connection by waiting on each wallet's `eth_accounts`, with no timeout. In T10's browser,
    an extension announced a provider over EIP-6963 that never answers, and the restore never ended. So wagmi does not
    look for announced wallets (`multiInjectedProviderDiscovery: false`), unlike the example.
  - Only a connection the wallet has confirmed counts (`status` is `connected`). During the restore wagmi 2 already
    reports the saved address as connected, so the page offers the button until the wallet answers.
- **On Vercel** (T16). The project builds from the repository's root by its `vercel.json`, which overrides the
  project's settings: `pnpm install --frozen-lockfile` for the whole workspace, as in CI, then
  `pnpm --filter app build`, and `packages/app/dist` served as static files. Production follows `main`, and every pull
  request gets a preview, which Vercel Authentication keeps private.
  - **Pages.** Each page but the home is a rewrite to `index.html`, so that a page loaded or reloaded at its own
    address works. A rewrite matches its path exactly, so `trailingSlash: false` first sends `/arena/` to `/arena`
    (308). Any other path gets `404.html`, a copy of `index.html` that the build writes (`vite.config.ts`), with a 404
    status: the app's own page in Italian rather than Vercel's. `scripts/vercel.ts`, in the package's test, fails while
    a page of `src/paths.ts` has no rewrite or a rewrite names no page; Classifica (T15) brought its own.
  - **Variables.** `VITE_GARDEN_ADDRESS` is set for Production and Preview, and reaches only deployments built after
    it changes. `VITE_SEPOLIA_RPC_URL` is not set: the app reads the public endpoint of Zama's preset, which it was
    tested against. An endpoint set there must answer `eth_getLogs` over 10,000 blocks, the Arena's ranges, and its
    URL ends up in the page, key included.
  - **Headers.** Every path is served with `Cross-Origin-Opener-Policy: same-origin` and
    `Cross-Origin-Embedder-Policy: credentialless`. They make the page cross-origin isolated, so the SDK gets
    `SharedArrayBuffer` and proves an input on `navigator.hardwareConcurrency` threads inside its worker. Measured on
    11 December 2026 in Chrome 158 on a 10-core Mac, against Season 0's Garden and Zama's Sepolia relayer, an
    encryption took 3.5 seconds instead of 6.1, and the first one, which fetches the keys, 7.0 instead of 9.3. The
    proof itself went from 3.3 seconds to 0.7. The rest, about 2.8 seconds, is the relayer's, mostly the SDK's fixed
    2.5-second wait before it first asks for the result.
    - Every path, not only the pages. The encrypt worker's script must carry COEP itself, or the browser refuses to
      start it in an isolated page (`coep-frame-resource-needs-coep-header`), and the SDK proves on the page's thread.
      `scripts/vercel.ts` fails if the header covers less.
    - `credentialless`, not `require-corp`. Chrome, Edge and Firefox isolate the page with either, and for this app
      the two are alike: it loads nothing from another origin but CORS fetches (Sepolia's endpoint, the relayer, the
      keys on S3). Safari does not know `credentialless`, so it stays single-threaded, as without the headers. With
      `require-corp` it would be isolated and take the threaded path, which nobody has tried on WebKit, MetaMask
      Mobile's browser on iOS included. Android's WebView, MetaMask Mobile's on Android, is never isolated.
    - The wallet. It is injected (`window.ethereum`), never a window the page opens, so COOP has nothing to cut. In
      Chrome, MetaMask 13.61 injected its provider and answered under the headers. Its prompts (the connection, the
      permit, a transaction) need an onboarded wallet, so they are checked on the pull request's preview, and the
      headers stay only while they work.
    - What the headers rule out later: a connector that opens a popup (Coinbase Wallet's SDK, WalletConnect's modal,
      a social login), and anything from another origin that is neither a CORS fetch nor loaded without cookies.
    - On a preview, Vercel's toolbar loads a frame from `vercel.live` that sends no COEP, so the browser blocks it and
      logs an error (vercel/vercel#16040). That is the toolbar, not the app; production has none.
- **On a local node.** `pnpm --filter garden anvil` starts an anvil with Zama's cleartext stack and Season 0's Garden,
  and writes `packages/app/.env.anvil.local`, which git ignores; `pnpm --filter app dev --mode anvil` then plays on it
  (`src/chain.ts`). The cleartext stack's gateway settings, which the SDK's anvil preset lacks, come from that file,
  written from `@fhevm/host-contracts-cleartext`, so the app depends on no package of the stack. The mode is fixed at
  build time: a production build holds Sepolia only, and drops the cleartext relayer. The app's end-to-end test plays
  there (§5); the stack encrypts nothing, so Sepolia is still the test of the real relayer.

## 5. Tests

- **Rules.** Every rule in `RULES.md` has a test that names its section.
- **Privacy.**
  - A stranger cannot decrypt any crystal's values, and nobody else can recompute one of its handles in the same
    block (§2.2, Handles).
  - After a transfer, the previous owner cannot decrypt the new level and MANA, even by recomputing the reseal: walked
    back through the executor's events, the new handles descend from a handle she can neither use nor make again.
  - `GARDEN_ZERO` is granted to Garden alone.
  - Fuzzed over random sequences, transfers included, read from the ACL: each live crystal's level and MANA are granted
    to its owner and to no other player, and its element to every player that has ever owned it. None of them is
    publicly decryptable, and no stored pot is either, or granted to a player. The players publish and close, so a
    lasting grant to whoever does would show.
  - A grant for one transaction is enough to leak a handle: whoever holds it may allow it to anyone, for good. The
    invariants run in a later transaction, so the tests check within the call's own: publishing grants nothing and
    makes nothing else public, whether the result counts for its season or only in the records, and neither the
    publisher, the shatterer, the attuner nor the closer may then use a pot or `GARDEN_ZERO`, nor the publisher any of
    the duel's handles.
  - No event or revert differs between a rise, a refused rise and a hold, or between a duel whose stakes moved and
    one whose stakes stayed.
  - Closing a season grants each winner's new balance to its owner only, and nobody can decrypt a pot. A close looks
    the same from outside whatever the pot holds.
- **Adversarial.** A forged outcome, a replayed proof and a second publish are rejected. A season cannot be
  closed early or twice. A crystal waiting in a lobby cannot be transferred, shattered or entered twice. A stake
  below or above its bounds is rejected. An owner that reenters while a charge comes back can neither shatter again
  nor sell the crystal it is shattering, which is burned before the charge leaves.
- **Ranking.** The same duels give the same top three whatever order their results are published in, and after each
  result the top three are exact for the results counted so far.
- **Conservation**, fuzzed: the ETH balance equals `CHARGE ×` live crystals, and the MANA in crystals and pots
  equals the MANA accrued, read with `plaintextOf`.
- **Nobody can change Garden** (`RULES.md` §3, invariant 4). Its external functions, read from the build's artifact, are
  exactly the game's of §2.4, its views and parameters, ERC-721's, and `confidentialProtocolId()` from
  `ZamaEthereumConfig`. Its runtime code holds no `DELEGATECALL`, `CALLCODE` or `SELFDESTRUCT`. A new function fails the
  test until the list and §2.4 follow it.
- **The deployment** (`Deploy.t.sol`). The script deploys Season 0 with the parameters of `RULES.md` §12, checked row by
  row, and with stake bounds that keep §7's tenth of a day's MANA and a day's, which the constructor does not enforce.
  The round's Garden differs from it only in time. The script refuses mainnet.
- **Sepolia's host contracts** (`fork/Sepolia.t.sol`, skipped unless `SEPOLIA_RPC_URL` is set). In a fork, the
  deployment and the calls of §2.4, with a `transferFrom`, run against the host contracts deployed on Sepolia, each as
  its own transaction. Each costs there the HCU per transaction of §2.6, as Sepolia's own HCULimit meters it; the meter
  has no reading for the depth. The caps are the ones rule 7 counts on. Only the two verifiers' answers are mocked: no
  key here signs for Sepolia's coprocessors or its KMS. Forge runs the fork in its own EVM, with Sepolia's state but
  not Sepolia's gas (§6): the test says nothing about gas.
- **The round** (`script/local.ts`, part of the package's `test`). The scripts of §6 play the round on a local node that
  holds the cleartext stack: the deployment script, then every call of §2.4, each followed by the checks the round
  makes on Sepolia. It is played three times: with nothing late, with the season ending between the rise and the duel,
  and with a result published too late to count. The local node prices gas as Sepolia did before Glamsterdam.
- **The app** (`packages/app/scripts/e2e.ts`, `pnpm --filter app e2e`, run by CI). The page of the player's crystals in
  headless Chrome, against Season 0's Garden on a local anvil with the cleartext stack (§4, "On a local node"), with a
  simulated wallet that anvil signs for. It checks §4 as a player meets it: nothing decrypted or signed before a click;
  a reload, another account or another chain showing nothing of what was decrypted; new handles read again without a
  signature; no gas limit and one transaction per double click; nothing decrypted in IndexedDB; the forge, a refused
  rise, a rise, a hold, the Arena's lock and the shatter, with the charge and the costs read from Garden.
  - In the Arena two accounts duel up to the publication, and a third only watches. A stake out of bounds is refused
    before the wallet; a lobby is opened, sealed for the other account, joined, and its result published with no
    signature and found again by the creator from the chain. The winner is the one `RULES.md` §7 gives for the two
    elements, its season counts it, and the stake moved in the challenger's MANA. A lobby is cancelled only once its
    timeout has passed, and a result published after its deadline counts only in the records. Each deadline shown is
    checked against Garden's parameters.
  - In the Classifica the season of that duel is followed to its close. In progress: its countdowns for the chain's
    time, the winner first in its ranking, and the other player's own score and place, with nothing signed. Ended,
    minutes later: among the seasons to close, with its deadline and no way to close it. Then closable: without a
    wallet the page shows every ranking and offers only to connect; the third account, which owns nothing, connects,
    has a first close refused in the wallet, and closes the season with one transaction and no gas limit. The season
    moves to the past ones, and the winner's owner finds the first place's share of the centre in its crystal's MANA,
    to the unit: the test counts the centre from the lives of the crystals that paid into it, since nobody can read
    it. A season without a ranking is closed too. The home's figures are checked against Garden, for a visitor, after
    a forge without a reload, and at the end: the live crystals, the charges and the ETH it holds, the season and its
    end.
  - The chain then turns while the page stays open, a block at a time at the very seconds: a season is in progress
    in its last second and ended in the next; in the last second its results count, Garden refuses a close mined in
    that second and the page offers none; in the next the page offers it. A season that someone else closes first is
    said so both ways: closed before the click, with nothing sent; and beaten into the same block by a rival close at
    a higher price, with the page's own transaction refused on chain.
  - What a receipt changed is read from its block on. One node cannot lag behind itself, so the test stands between
    the page and the node and plays the one behind: after a publication and after a close, the endpoint's head is
    for a few seconds one block short of the receipt's. Meanwhile the page keeps what the receipt wrote, and every
    `duelOf` and `rankingOf` it sends, then and after, names a block from the receipt's on, never that head nor the
    latest. The same way, a lobby whose crystal is read once as by a node that does not have the block stays on the
    list while the read is made again, and one whose crystal Garden says does not exist is left out.
  - `scripts/seasons.ts`, in the package's test, checks the season arithmetic and the countdown's words on fixed
    values, at the very seconds where Garden's `currentSeason` and `_closable` turn.
- **Mocks are not production.** The test stack computes in cleartext; T09 played a full round on Sepolia (§6).

## 6. Deployment

- **The script.** `script/Deploy.s.sol` deploys `Garden` and holds no key: Forge signs with the account it is given.
  - `run()` deploys Season 0, with the parameters of `RULES.md` §12.
  - `round()` deploys the Garden of the scripted round, which is Season 0 with time compressed: one MANA a second,
    seasons of 30 minutes, a close delay of 10 minutes and a lobby timeout of one minute. A rise, a duel whose stakes
    move and a season's close then fit in under an hour. At the Season 0 rate a short round would move no MANA, and
    every balance, stake and prize it checked would be zero.
  - It refuses every chain but Sepolia and a local node, and `--verify` verifies the source on Etherscan with the
    build's settings (§3).
  - On Sepolia it is sent with `--skip-simulation`, so that Forge takes the deployment's gas from the node. By its
    own simulation, which prices gas as Sepolia did before Glamsterdam, Forge gives the deployment 5.9 million gas of
    the 31.2 million it takes.
  - And with `--force`, which builds everything again first. Forge 1.7.1's cache does not count the remappings, and
    solc writes them into the metadata at the end of the bytecode. After a change to `remappings.txt`, a file that has
    not changed keeps its older artifact, with other metadata than the code the script deploys, and `--verify` finds
    no match (below).
- **The round.** `script/round.ts` plays T09's round on the Garden that `round()` deployed: two crystals, a rise, a
  lobby cancelled and one fought, the duel's publication, a transfer, the season's close and both crystals shattered.
  That is every call of §2.4.
  - After each transaction it checks what the rules say must have happened: by decrypting as the owner through Zama's
    SDK, by reading the ACL for who may decrypt what, and by asking Garden to do what it must refuse.
  - It plays with two accounts it makes itself, and asks to be sent the ETH they need: the two charges, which come back
    when the crystals are shattered, and gas for the round at twice the fees its node suggests. What is left goes back
    at the end. No other key enters the process.
  - Every transaction it sends, ETH transfers included, is given the gas the node estimates and 30% more, and its
    receipt is checked: one that fails on chain stops the round, which can then be run again.
  - Its state is saved after every step under `.round/`, out of git, so a round that is interrupted goes on from where
    it stopped, and sends no transaction twice.
  - Time can get in its way on Sepolia, where every result waits for the coprocessors and the relayer. If the season
    ends between the rise and the duel, it closes the earlier season while the duel's is in progress, so that the
    rise's MANA carries over and the duel's close still has a prize to divide. If it cannot show something, such as a
    prize when the result came too late to count, it says so in the record with a warning.
  - `pnpm --filter garden round:recover` is the way out of a round that cannot go on: it shatters the crystals the two
    accounts still own and sends back what they hold.
- **The record.** `pnpm --filter garden record` writes `docs/season0-deployment.md` from the chain, Foundry's broadcast
  logs and the round's state: both Gardens and the deployments of them that failed, the host contracts as they
  answered, every call the round made to Garden and what it showed. What neither the chain nor the logs hold, such as
  what Etherscan answered, is written by hand under its last line, and the command keeps it.
- Alessio deploys, or gives an explicit go-ahead. Private keys never enter the repository.
- **Locally.** `pnpm --filter garden round:local` starts an anvil, puts Zama's cleartext stack on it
  (`script/LocalStack.s.sol`), deploys the round's Garden with the deployment script and plays the round with the same
  code. It takes seconds: a local node is moved through time where Sepolia is waited for. `pnpm --filter garden anvil`
  does the same with Season 0's Garden and keeps the node running for the app (§4); typing a number of hours moves it
  forward.
- **What the tests cannot show** (T08's review, F5). The HCU in §2.6 comes from the test stack's own host contracts
  (`@fhevm/forge` 0.13.1: FHEVMExecutor v0.5.0, HCULimit v0.3.0, ACL v0.4.0). On Sepolia, T09 checks:
  - the versions the host contracts report (`getVersion()`);
  - the per-block HCU cap that every application outside its whitelist shares (`getGlobalHCUCapPerBlock()`,
    `isBlockHCUWhitelisted`). Zama's test library says the deployed hosts set it at its ceiling. A lower cap could make
    a join or a close fail in a busy block, but never `publish`, which costs no HCU;
  - a transfer in the scripted round, so that the reseal, the cast of `GARDEN_ZERO` and the `or`, runs on the real
    coprocessor at least once;
  - gas. Sepolia runs Glamsterdam, and Forge, the fork test and the local round price gas by the rules before it.
    Only a Sepolia node says what a transaction takes there: its estimate, `eth_simulateV1`, or the transaction itself.
- **What T09 found**, on 30 November 2026 at block 12,244,830, before deploying anything:
  - Sepolia's host contracts are newer than the test stack's, and than any release of `@fhevm/solidity`, whose latest
    is the 0.13.4 Garden is built on: ACL v0.5.0, FHEVMExecutor v0.6.0, KMSVerifier v0.4.0 and HCULimit v0.5.0, with
    InputVerifier at v0.2.0 as in the tests.
  - Nothing Garden relies on has changed. In a fork, the deployment and the calls of §2.4 run against those contracts
    and cost, per transaction, the HCU of §2.6 (`test/fork/Sepolia.t.sol`). Sepolia's meter has no reading for the
    depth.
  - The caps are 20,000,000 per transaction and 5,000,000 deep, as rule 7 has them. The cap per block is at its
    ceiling, and Garden is on no whitelist.
  - Proofs made on Sepolia verify with the library Garden is built on. A choice encrypted through Zama's relayer is
    accepted by `attune`, and refused from another sender. A public decryption with its KMS proof is accepted by
    `FHE.checkSignatures`, and refused for another value. Both were checked once by hand, in a fork with nothing
    mocked.
  - Left for the round on Sepolia: the values the coprocessors compute and the KMS decrypts for an owner, the
    transfer's reseal among them.
- **What the first deployments found**, on 2 December 2026:
  - Alessio's first two deployments of the round's Garden ran out of gas, and both failed where the code is stored,
    after the constructor's calls to the host contracts had gone through: "contract creation code storage out of gas".
    - `0xe9fc45ccbf33b6112eb674cd2f15571f20bcf9c35132ce0b1732224c6488e934`, with 5,886,461 gas, at block 12,257,477;
    - `0x2d56238681860526c608a405ed71246522ba92b08501e3291a0eabd49a0be916`, with 13,584,141, at block 12,257,597.
  - Sepolia has run Glamsterdam since 6 October 2026, from block 11,856,337. With EIP-8037, creating state is charged
    by the byte on top of the execution: 1,530 gas per byte of deployed code where it was 200, 183,600 per new account
    and 97,920 per new storage slot. Garden's deployment takes 31,174,907 gas there, 29.8 million of it for its 19,506
    bytes of code.
  - Foundry 1.7.1 does not implement Glamsterdam: `anvil --hardfork amsterdam` stops on "unimplemented Amsterdam".
    `forge script` gives a deployment the gas of its own simulation, 4,528,047, times the multiplier, unless
    `--skip-simulation` makes it ask the node.
  - The cap of 2^24 gas per transaction (EIP-7825) now bounds the execution only. A transaction may be given more, and
    the gas for new state comes from what lies above the cap.
  - The host contracts had not changed since 30 November: the same implementations, versions and code.
  - What the round's calls take on Sepolia, simulated with `eth_simulateV1` at block 12,257,803 on two clients, reth
    and Nethermind, which agree. The two verifiers are stubbed there; their own cost, read from real transactions on
    Sepolia, is added. With its transfers of ETH, the round takes about 13.5 million gas.

    | Call | Gas on Sepolia |
    |---|---|
    | the deployment | 31,174,907 |
    | `forge`, the first; then 1,574,480 and 1,476,560 | 1,770,320 |
    | `attune`, with the input verifier's 165,922 | 1,453,130 |
    | `openLobby`, the first; then 1,103,676 | 1,201,596 |
    | `cancelLobby` | 537,334 |
    | `joinLobby`, the first; then 2,073,062 | 2,170,982 |
    | `publish`, with the KMS verifier's 282,588 to 323,288 | 909,000 to 950,000 |
    | `transferFrom` | 763,840 |
    | `closeSeason`, one winner; three winners take 1,818,428 | 896,900 |
    | `shatter` | 370,341 to 393,573 |
  - A transfer of ETH takes 204,600 gas to an account that does not exist yet, and 21,000 to one that does. The round
    gave Bob's first funding a fixed 21,000, which would have failed. It now takes every gas limit from the node.
- **What the round showed**, on 3 December 2026 (`docs/season0-deployment.md`):
  - Every check passed, with no warning. The values the coprocessors computed and the KMS decrypted were the ones the
    rules give, the transfer's reseal among them, and the ACL let nobody else decrypt them. Alice and Bob sent 16
    transactions, and none failed.
  - Each call took the gas the simulation of 2 December gave, to within a few hundred. `publish`, whose KMS check the
    simulation could only price from other contracts' transactions, came out just above that range:

    | Call | Simulated | In the round |
    |---|---|---|
    | `forge`, Alice's, then Bob's | 1,770,320 and 1,574,480 | 1,770,316 and 1,574,480 |
    | `attune` | 1,453,130 | 1,452,675 |
    | `openLobby`, the first, then the second | 1,201,596 and 1,103,676 | 1,201,596 and 1,103,676 |
    | `cancelLobby` | 537,334 | 537,330 |
    | `joinLobby` | 2,170,982 | 2,170,982 |
    | `publish` | 909,000 to 950,000 | 952,768 |
    | `transferFrom` | 763,840 | 764,208 |
    | `closeSeason`, one winner | 896,900 | 896,896 |
    | `shatter`, twice | 393,573 and 370,341 | 393,573 and 370,337 |
    | ETH to an account that did not exist yet, then to one that did | 204,600 and 21,000 | 204,600 and 21,000 |

    The twelve calls took 13,188,837 gas, and the round 13,456,437 with its transfers of ETH. At base fees of 20 to 152
    wei that cost 485,219,463 wei: of the 0.025 ETH sent to Alice, 0.0249999995 came back. The round's Garden took the
    31,174,907 gas the simulation gave for its deployment, and Season 0's 12 more, for a non-zero byte more in its
    arguments.
  - Alice's ETH arrived at 09:30:48 UTC, in block 12,262,275. From there to the last refund the round took 26 minutes.
    Its twelve calls took 24 min 48 s, of which 18 min 36 s went on waiting for the season to end and its close delay
    to pass, and a minute on the lobby's timeout. The round had been started at 23:14 the evening before, and its
    calls began once the ETH arrived.
  - The relayer answered within a block. Where nothing else had to be waited for, the round decrypted what the
    transaction before had computed, checked it, and had its next transaction mined in the following block: 12 s from
    block to block after `attune`, `cancelLobby` and the second `openLobby`, and from Alice's `forge` to her transfer
    to Bob. The public decryption of the duel's outcome with its KMS proof took one block more: 24 s from `joinLobby`
    to `publish`. A result that is not ready is asked for again after 20 s (`script/lib/fhe.ts`), so in those steps
    the first answer was the result. The encrypted input of `attune` was made, sent and mined within 26 s of the
    crystal having the MANA it needed.
- **What the verification found**, on 4 December 2026:
  - `--verify` found no matching bytecode for either Garden, and `forge verify-contract --guess-constructor-args`
    answered "Local bytecode doesn't match on-chain bytecode".
  - The code on chain was right. A clean build of this commit reproduces both creation codes and both runtimes byte
    for byte, immutables and constructor arguments aside, and so does solc 0.8.24 on the input Forge sends to
    Etherscan.
  - `out/Garden.sol/Garden.json` was older: built on 26 November, before T09 added `@fhevm/host-contracts-cleartext/`
    to `remappings.txt`. Forge's cache kept it, while `Deploy.s.sol`, built after the change, carried a Garden compiled
    with the new list. The two differed only in the 32 bytes of the metadata's hash.
  - After `forge build --force`, `forge verify-contract` with the constructor's arguments verified Season 0's Garden
    as an exact match. Etherscan shows the round's as a similar match: the same code as Season 0's.

The commands, from `packages/garden`. `<account>` is a key in Foundry's encrypted keystore (`cast wallet import`), and
`<address>` takes back what the round does not spend. Any Sepolia endpoint will do: the round reads nothing older than
a minute. The Etherscan key is for `--verify`.

```bash
export SEPOLIA_RPC_URL=<a Sepolia endpoint>
export ETHERSCAN_API_KEY=<key>
```

What Sepolia's host contracts answer today. It sends nothing, and says nothing about gas.

```bash
forge test --match-path "test/fork/*" -vv
```

The round's Garden, then the round. It takes under 45 minutes, most of them waiting for a season to close: 26 on
3 December.

```bash
forge script script/Deploy.s.sol --sig "round()" --rpc-url "$SEPOLIA_RPC_URL" --account <account> --broadcast --verify --skip-simulation --force
ROUND_REFUND_TO=<address> pnpm round
```

Season 0's Garden, then the record.

```bash
forge script script/Deploy.s.sol --rpc-url "$SEPOLIA_RPC_URL" --account <account> --broadcast --verify --skip-simulation --force
pnpm record
```

The blocks hold no comments: zsh, the default shell on macOS, does not take them at its prompt.

A `forge script` that deployed and then failed to verify must not be run again as it is: it would deploy a second
Garden. Add `--resume` to the same command, which verifies the one already there. The record reads the receipts of
every deployment, the failed ones included: write it against a node that keeps old receipts, as an archive endpoint
does.

## 7. Before mainnet (not in Season 0)

- **The Monolith stakes.** The charges go into ETH staking, and MANA becomes the real yield, divided equally.
- **Crossing.** A successor contract names its predecessor at construction. A crystal's owner, and only the
  owner, can carry the crystal across: the old contract burns it, sends its charge and grants the successor access
  to its encrypted values, and the successor accepts crystals only from its predecessor. Without this, an
  immutable contract can only be left by shattering.
- **The rest:** the ranking weakness in `RULES.md` §8, a security audit and a legal review.
