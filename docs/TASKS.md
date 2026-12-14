# Season 0 backlog

> **Deadline:** the Zama Developer Program, Mainnet Season 5 (Confidential Gaming), closes on
> **14 December 2026 at 23:59 AoE**. The submission needs the contract and the frontend, clear documentation, a
> 3-minute video pitch by a real person, an X post, and a deployment on Sepolia.
>
> The game: [`RULES.md`](RULES.md). The design: [`SEASON0.md`](SEASON0.md). How to work: [`CLAUDE.md`](../CLAUDE.md).

Take the first unchecked task whose milestone has started. One task, one branch, one pull request, and the pull
request ticks its task here.

## Before starting (Alessio)

- [x] Merge #1 (CI and the local deploy fix), #3 (the rules), then this pull request.
- [x] Open the repository in Claude Code and accept Zama's plugin marketplace when asked (see `CLAUDE.md`).
- [x] Put at least 0.2 Sepolia ETH on the deployer wallet.

## M0 — Foundations (by Sunday 22 November)

- [x] **T01 · Node 24 and `packages/garden`.** First move the workspace to Node 24: `.nvmrc` and the root `engines`
  still say 20, and CI and Vercel follow them. The MUD MVP must keep building and passing its tests on Node 24; if
  it cannot, stop and report. Then scaffold `packages/garden`: Foundry with `@fhevm/forge`, set up as its README
  describes, and a smoke test that encrypts an input, computes on it and decrypts the result. The root `build` and
  `test` scripts run every package, so the existing CI job covers the new one.
  *Done when* `pnpm --filter garden test` passes locally and in CI, and the MVP's checks stay green.
- [x] **T02 · Duel spike (gate).** A throwaway contract under `packages/garden/test/spike/` that implements *Join*
  and *Publish* from `SEASON0.md` §2.2 for two crystals with given elements and levels. Test all nine element
  pairs, mirrors with a higher, lower and equal level, the three forfeit cases, and a forged and a replayed proof.
  Measure the HCU of joining.
  *Done when* the tests pass and the pull request reports the HCU. If joining exceeds half of either cap, stop
  and report before T03.

## M1 — The Garden contract (by Sunday 29 November)

- [x] **T03 · Crystals.** ERC-721, `forge`, `shatter` and MANA accrual.
  *Done when* the tests cover `RULES.md` §4–5, ETH conservation, a stranger failing to decrypt, and the spread of
  elements over 300 forges.
- [x] **T04 · The Sanctuary.** `attune` with the encrypted *rise* or *hold*, costs, the maximum level, and spent MANA
  flowing into the season's pot.
  *Done when* the tests cover `RULES.md` §6, including that a rise, a refused rise and a hold look the same from
  outside.
- [x] **T05 · Lobbies and duels.** `openLobby` with the stake bounds, `cancelLobby`, `joinLobby` and `publish`, built
  from the spike, with locks and lifetime records.
  *Done when* the tests cover `RULES.md` §7 and the adversarial cases in `SEASON0.md` §5.
- [x] **T06 · Seasons.** The season index from deployment, wins and losses per season, the top three with
  tie-breaks, the close delay, `closeSeason` with encrypted shares, and the rollover.
  *Done when* the tests cover `RULES.md` §8.
- [x] **T07 · Transfers.** The lock check, and sealing the crystal again for its new owner.
  *Done when* a test shows that the previous owner cannot decrypt the new level and MANA.
- [x] **T08 · Hardening.** Check the rules in `SEASON0.md` §2.3 one by one in the pull request, check the contract
  size, fill in the HCU table in §2.6, and have a subagent that has not seen the contract being written review it
  against the invariants in `RULES.md` §3.
  *Done when* every finding is fixed or recorded with a reason.
- [x] **T09 · Sepolia.** The deployment script, verification on Etherscan, and a scripted full round on Sepolia:
  two crystals, an attunement, a lobby, a duel, its publication, a transfer and a season closed. Use a deployment
  with a short season for the round, and make the checks in `SEASON0.md` §6. Record the addresses and transaction
  hashes in `docs/season0-deployment.md`. Alessio deploys, or gives the go-ahead.

## M2 — The app (live on Vercel by Friday 11 December)

Season 0's Garden has run since 4 December at 11:34 UTC, and its seasons last three days. The third, the last to
close before the submission, runs from 10 December at 11:34 UTC: the app goes live during it, and the playtest (T19)
plays the rest of it and closes it. So the app keeps to what playing needs. T12 and T13 are one pull request (#24),
and the results feed of T14 and the past seasons of T15 wait until after the submission.

- [x] **T10 · Scaffold `packages/app`.** From the `react-wagmi` example of `@zama-fhe/react-sdk` at the installed
  version, on Sepolia, with the Garden ABI taken from the build.
- [x] **T11 · Visual identity.** Before any page is built: a direction derived from the banner (the white garden, the
  monolith, the small white tables) and the three elements. Palette, type, how a crystal and the Monolith look, on
  desktop and mobile, shown on the Monolith home view with Italian copy.
  *Done when* Alessio approves the direction. Every page after follows it.
- [x] **T12 · La Forgia.** Forging, the list of my crystals, and shattering. Decrypting my crystal on a click.
- [x] **T13 · Santuario.** Attuning with *rise* or *hold*, the pending states, and the values refreshed afterwards.
- [x] **T14 · L'Arena.** Open lobbies; opening, cancelling and joining; my duels; publishing pending results; the
  results feed. The feed waits until after the submission; each pending result says until when it counts for its
  season.
- [ ] **T15 · Classifica and the Monolith.** The season ranking, its countdown, past seasons, and the close button
  when a season is due. The home view filled with the state of the world.
- [x] **T16 · Vercel.** Configuration for `packages/app`, the COOP and COEP headers checked against the wallets, and
  the Garden address from the environment. Alessio points the Vercel project at the app. Done before T15, so that the
  app goes live with the pages it has; T15 reaches production when it is merged.

## M3 — Keeper, documentation, playtest (11 to 13 December)

T18 is done while the playtest runs. T17 only if there is time: the app publishes results and closes seasons too.

- [ ] **T17 · Keeper.** A Node script using `@zama-fhe/sdk/node` that publishes pending duels and closes seasons
  that are due. Run by hand or on a schedule.
- [x] **T18 · Documentation for the judges.** A Season 0 section in the README: what is secret and why the game
  needs FHE (`RULES.md` §10), how to play, the verified contract addresses, and how to run the tests. Add an
  outline for the 3-minute video. The README now opens with Season 0, the MVP follows it, and the outline is
  `VIDEO.md`.
- [ ] **T19 · Playtest.** At least three real players on Sepolia in Season 0's third season, from the app's launch
  until the season can be closed, on 13 December at 12:34 UTC, with their results published before then. Issues fixed
  or recorded. *Not met.* The app went live on the evening of 11 December and no other player came: season 3 holds
  one duel, fought between two of Alessio's crystals on 11 December and published in time.

## Submission (Alessio, 13–14 December)

- [ ] Record the 3-minute video once the third season has closed, so that it can show a close. It must show a
  real person: AI-generated video or voice is not accepted.
- [ ] Publish the X post introducing the project.
- [ ] Submit the form before 14 December at 23:59 AoE.

## After Season 0

See `SEASON0.md` §7: the staking Monolith, crossing to a successor contract, the ranking fix, an audit and a legal
review.
