# Season 0 on Sepolia

> Written by `pnpm --filter garden record` from the chain, Foundry's broadcast logs and the state of the scripted
> round (`packages/garden/script/round.ts`). Edit by hand only under the line at the end that says so; for the
> rest, run the command again.

## Garden

The Garden of Season 0, with the parameters of `RULES.md` §12. It has no owner and cannot be changed
(`SEASON0.md` §2): its deployer keeps no role.

| | |
|---|---|
| Address | [`0xFbE59756098f26af7A8d8FaA93cdb51b9E313888`](https://sepolia.etherscan.io/address/0xFbE59756098f26af7A8d8FaA93cdb51b9E313888) |
| Deployed | [`0x8eae9367…dbe50707`](https://sepolia.etherscan.io/tx/0x8eae93674d518ec356e64de98b8bf8fcd756f2454cf91dedbdd496d6dbe50707), block 12269256, 2026-12-04 11:34 UTC |
| Deployer | [`0x023D0149D269BE66E2615a2d8f86c1FA650bb89c`](https://sepolia.etherscan.io/address/0x023D0149D269BE66E2615a2d8f86c1FA650bb89c) |

| Parameter | Value |
|---|---|
| Charge | 0.01 ETH |
| MANA flow | 100 MANA per crystal per day, one every 14 min 24 s |
| Level cost | 50 × L² MANA, from level L to L + 1 |
| Maximum level | 10 |
| Stake | From 10 to 100 MANA |
| Lobby timeout | 1 day |
| Season length | 3 days |
| Season close delay | 1 h |
| Prize split | 50% / 30% / 20% |
| Season 1 began | 2026-12-04 11:34 UTC |

## The round

A full round played by `packages/garden/script/round.ts` between two accounts made for it, on a Garden deployed
for it: Season 0 with time compressed, so that a rise, a duel whose stakes move and a season's close fit in
under an hour (`script/Deploy.s.sol`, `shortSeason`). After each transaction the script checked what the rules
say must have happened: by decrypting as the owner, by reading the ACL for who may decrypt what, and by asking
Garden to do what it must refuse. The two crystals were forged for the round and shattered at its end, so what
their owners decrypted is written out below.

Played from 2026-12-02 23:14 UTC to 2026-12-03 09:56 UTC: every check passed.

### Its Garden

| | |
|---|---|
| Address | [`0x8534803B6BeA860F54A20E1376A8B2Ea25295D88`](https://sepolia.etherscan.io/address/0x8534803B6BeA860F54A20E1376A8B2Ea25295D88) |
| Deployed | [`0xc45ab00c…884a3741`](https://sepolia.etherscan.io/tx/0xc45ab00cf46dbd05bb57d52452afd40f9643b2094d2cc3ce23c67e0f884a3741), block 12259568, 2026-12-02 23:13 UTC |
| Deployer | [`0x023D0149D269BE66E2615a2d8f86c1FA650bb89c`](https://sepolia.etherscan.io/address/0x023D0149D269BE66E2615a2d8f86c1FA650bb89c) |

2 other deployments with the same parameters failed on chain (see `SEASON0.md` §6):

| Transaction | Block | Gas given | Gas used |
|---|---|---|---|
| [`0xe9fc45cc…6488e934`](https://sepolia.etherscan.io/tx/0xe9fc45ccbf33b6112eb674cd2f15571f20bcf9c35132ce0b1732224c6488e934) | 12257477, 2026-12-02 15:21 UTC | 5,886,461 | 5,886,461 |
| [`0x2d562386…9a0be916`](https://sepolia.etherscan.io/tx/0x2d56238681860526c608a405ed71246522ba92b08501e3291a0eabd49a0be916) | 12257597, 2026-12-02 15:47 UTC | 13,584,141 | 13,584,141 |

| Parameter | Value |
|---|---|
| Charge | 0.01 ETH |
| MANA flow | 86,400 MANA per crystal per day, one every 1 s |
| Level cost | 50 × L² MANA, from level L to L + 1 |
| Maximum level | 10 |
| Stake | From 10 to 100 MANA |
| Lobby timeout | 1 min |
| Season length | 30 min |
| Season close delay | 10 min |
| Prize split | 50% / 30% / 20% |
| Season 1 began | 2026-12-02 23:13 UTC |

### Zama's host contracts

As they answered at block 12259570 (`SEASON0.md` §6). The test stack is the one `SEASON0.md` §2.6 was
measured on.

| Contract | Address | Reports | Test stack |
|---|---|---|---|
| ACL | [`0xf0Ffdc93b7E186bC2f8CB3dAA75D86d1930A433D`](https://sepolia.etherscan.io/address/0xf0Ffdc93b7E186bC2f8CB3dAA75D86d1930A433D) | ACL v0.5.0 | ACL v0.4.0 |
| FHEVMExecutor | [`0x92C920834Ec8941d2C77D188936E1f7A6f49c127`](https://sepolia.etherscan.io/address/0x92C920834Ec8941d2C77D188936E1f7A6f49c127) | FHEVMExecutor v0.6.0 | FHEVMExecutor v0.5.0 |
| KMSVerifier | [`0xbE0E383937d564D7FF0BC3b46c51f0bF8d5C311A`](https://sepolia.etherscan.io/address/0xbE0E383937d564D7FF0BC3b46c51f0bF8d5C311A) | KMSVerifier v0.4.0 | KMSVerifier v0.3.0 |
| InputVerifier | [`0xBBC1fFCdc7C316aAAd72E807D9b0272BE8F84DA0`](https://sepolia.etherscan.io/address/0xBBC1fFCdc7C316aAAd72E807D9b0272BE8F84DA0) | InputVerifier v0.2.0 | InputVerifier v0.2.0 |
| HCULimit | [`0xa10998783c8CF88D886Bc30307e631D6686F0A22`](https://sepolia.etherscan.io/address/0xa10998783c8CF88D886Bc30307e631D6686F0A22) | HCULimit v0.5.0 | HCULimit v0.3.0 |

- HCU caps: 20,000,000 per transaction and 5,000,000 deep (`SEASON0.md` §2.3, rule 7).
- HCU cap per block: 281,474,976,710,655, its ceiling. Garden is not exempt from it.

### Transactions

| | Step | By | Transaction | Block | Gas |
|---|---|---|---|---|---|
| 1 | Alice forges a crystal | Alice | [`0xcf8dc068…5baffd8a`](https://sepolia.etherscan.io/tx/0xcf8dc068958286dc583179f6f34c00aed13294df0f42efb1a3d915dc5baffd8a) | 12262277 | 1,770,316 |
| 2 | Bob forges a crystal | Bob | [`0xbb023fec…d5ee9d07`](https://sepolia.etherscan.io/tx/0xbb023fec40626ad5fd2c2f1a542804dcacf86376822c344363d907c3d5ee9d07) | 12262280 | 1,574,480 |
| 3 | Alice attunes her crystal with an encrypted rise | Alice | [`0x64c3ed2e…1575e042`](https://sepolia.etherscan.io/tx/0x64c3ed2e6735b77f97d7da1686775bfb1e86de3ff0db4b399e8437c91575e042) | 12262284 | 1,452,675 |
| 4 | A lobby, to be cancelled | Alice | [`0x3b9de807…02fbcc18`](https://sepolia.etherscan.io/tx/0x3b9de8074abeab82905e4b0b228c24f25477d4bd495f6b55cc046dee02fbcc18) | 12262285 | 1,201,596 |
| 5 | Alice cancels the first lobby | Alice | [`0x00843bb7…03f3aba2`](https://sepolia.etherscan.io/tx/0x00843bb7513c656791c9f4bf983abdf489e2eb7a4882e12ac2c6442b03f3aba2) | 12262290 | 537,330 |
| 6 | A lobby, to be fought | Alice | [`0xf75690ab…9ef56fb1`](https://sepolia.etherscan.io/tx/0xf75690abd9bad594ff272beae98e57dbcdcbc088eef0bd5545d7ddbe9ef56fb1) | 12262291 | 1,103,676 |
| 7 | Bob joins the lobby and the duel is fought | Bob | [`0x4ef98ec0…0277be88`](https://sepolia.etherscan.io/tx/0x4ef98ec04d98e3cf80f61f786f22aa86d39829e342411165ed827c0d0277be88) | 12262292 | 2,170,982 |
| 8 | Bob publishes the outcome with the KMS proof | Bob | [`0x2105adc0…6f0734a9`](https://sepolia.etherscan.io/tx/0x2105adc0cbdd464f84e240dee107c933dbacd07f276d2c3a412942246f0734a9) | 12262293 | 952,768 |
| 9 | Alice transfers her crystal to Bob | Alice | [`0x76ba5948…efb43a65`](https://sepolia.etherscan.io/tx/0x76ba5948daeb52d7c1da33bae3283854185e76b91e69ceefc2827f66efb43a65) | 12262295 | 764,208 |
| 10 | Alice, who owns nothing now, closes the season | Alice | [`0x5edcce76…4105ec58`](https://sepolia.etherscan.io/tx/0x5edcce7696ff48e93b8772250032ed03ccdfb54ce520c48fc86139f74105ec58) | 12262376 | 896,896 |
| 11 | Bob shatters crystal 1 | Bob | [`0xa7c21f40…f12e3bd1`](https://sepolia.etherscan.io/tx/0xa7c21f408d3d645cd3df284ecb2d01cfdc48ac4b493b9f0e62215970f12e3bd1) | 12262381 | 393,573 |
| 12 | Bob shatters crystal 2 | Bob | [`0x5af6a33a…779357c9`](https://sepolia.etherscan.io/tx/0x5af6a33a290b4ea5c2a7644b6b01581033f7e8be78cdb2f98a3045bf779357c9) | 12262382 | 370,337 |

### What each step showed

- **Zama's host contracts**
  - The ACL is not paused, and the HCU caps are the ones SEASON0.md §2.3 counts on
  - Not the versions SEASON0.md §2.6 was measured on: ACL v0.5.0 (test stack: ACL v0.4.0), FHEVMExecutor v0.6.0 (test stack: FHEVMExecutor v0.5.0), KMSVerifier v0.4.0 (test stack: KMSVerifier v0.3.0), HCULimit v0.5.0 (test stack: HCULimit v0.3.0)
- **Alice forges a crystal**
  - Crystal 1: Earth, level 1, 0 MANA, as its owner decrypts it
  - The ACL grants its three handles to Garden and Alice, not to Bob, and none is public
- **Bob forges a crystal**
  - Crystal 2: Fire, level 1, 0 MANA, as its owner decrypts it
  - The ACL grants its three handles to Garden and Bob, not to Alice, and none is public
- **Alice attunes her crystal with an encrypted rise**
  - Crystal 1 rose to level 2 and paid 50 MANA into the centre of season 21: 46 MANA left
  - Garden refuses the same encrypted choice a second time (ChoiceReused)
  - The ACL grants the centre's total to Garden and to neither player, and it is not public
- **A lobby, to be cancelled**
  - Lobby 1 with a stake of 10 MANA: crystal 1 put it up and holds 48
  - Garden refuses to transfer the waiting crystal (CrystalWaiting)
- **Alice cancels the first lobby**
  - Garden refused to cancel it before the timeout (TooEarlyToCancel)
  - Lobby 1 cancelled: crystal 1 took its 10 MANA back and holds 142
- **A lobby, to be fought**
  - Lobby 2 with a stake of 10 MANA: crystal 1 put it up and holds 144
  - Garden refuses to transfer the waiting crystal (CrystalWaiting)
- **Bob joins the lobby and the duel is fought**
  - Duel 1 of season 21: crystal 1 against crystal 2, for 10 MANA
  - The ACL makes the outcome public and nothing else, and neither player may read the other's balance
- **Bob publishes the outcome with the KMS proof**
  - Earth at level 2 against Fire at level 1: the challenger wins by RULES.md §7, and so the KMS decrypted
  - The KMS verifier refused the opposite outcome with the same proof (0x6475522d)
  - Crystal 2 won: 1 win in its record and first in season 21; crystal 1 has 1 loss
  - The stake moved: crystal 1 holds 156 MANA and crystal 2 holds 190
- **Alice transfers her crystal to Bob**
  - Crystal 1 is Bob's, with new handles for the same values: Earth, level 2, 156 MANA, as Bob decrypts them
  - The ACL grants the new level and MANA to Garden and Bob, not to Alice, who keeps the element (RULES.md §4)
  - Alice asked to decrypt the new level and MANA and was refused by the SDK, which reads the ACL before it asks the relayer
- **Alice, who owns nothing now, closes the season**
  - Garden refused to close it before the delay had passed (TooEarlyToClose)
  - Crystal 2, in place 1, took 25 of the 50 MANA in the centre
  - The other 25 MANA went to the centre of season 22
  - Crystal 1 holds 156 MANA and crystal 2 holds 1379, as their owner decrypts them
- **Bob shatters crystal 1**
  - Crystal 1 is burned, its charge of 0.01 ETH is back with Bob, and its record stays: 0 won, 1 lost
- **Bob shatters crystal 2**
  - Crystal 2 is burned, its charge of 0.01 ETH is back with Bob, and its record stays: 1 won, 0 lost

<!-- Written by hand below this line. `pnpm --filter garden record` keeps it. -->

## Verification on Etherscan

Both Gardens are `src/Garden.sol` as T08 left it, compiled with solc 0.8.24, the optimizer at 200 runs and EVM
`cancun` (`SEASON0.md` §3). Alessio verified them on 4 December 2026 with `forge verify-contract` and the
constructor's arguments, after `forge build --force`. The first attempts, with `--verify` and with
`--guess-constructor-args`, had compared the chain with a build artifact older than T09's remappings
(`SEASON0.md` §6).

| Garden | Etherscan |
|---|---|
| Season 0's, [`0xFbE59756098f26af7A8d8FaA93cdb51b9E313888`](https://sepolia.etherscan.io/address/0xFbE59756098f26af7A8d8FaA93cdb51b9E313888#code) | Exact match |
| The round's, [`0x8534803B6BeA860F54A20E1376A8B2Ea25295D88`](https://sepolia.etherscan.io/address/0x8534803B6BeA860F54A20E1376A8B2Ea25295D88#code) | Similar match, to Season 0's Garden: the same code, with other constructor arguments |
