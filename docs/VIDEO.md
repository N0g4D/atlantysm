# The 3-minute video

> The outline of the video that presents Season 0 (`TASKS.md`, Closing), for Alessio's portfolio and for a later
> season of Zama's Developer Program. It shows a real person, Alessio on camera and in his own voice: the program did
> not accept AI-generated video or voice.

Recorded on [atlantysm.vercel.app](https://atlantysm.vercel.app), on Sepolia, with two MetaMask accounts: A owns
crystal 1 and B owns crystal 2. The app speaks Italian, so the voice says in English what each click does.

## Before recording

- Both accounts on Sepolia with some ETH, and MetaMask's optional "added protection" turned off: on a testnet it only
  adds to the fee.
- Season 3 must still be open to closing: do not close it while rehearsing. Its only duel, won by crystal 1, makes
  crystal 1 first in its ranking.
- A tab on `Garden`'s events, to show what the chain sees:
  [eth-sepolia.blockscout.com/address/0xFbE5…3888?tab=logs](https://eth-sepolia.blockscout.com/address/0xFbE59756098f26af7A8d8FaA93cdb51b9E313888?tab=logs).
- Record in pieces and cut the waits for blocks and for the KMS. Keep the whole under three minutes.

## Outline

| Time | On screen | What is said |
|---|---|---|
| 0:00–0:20 | Alessio on camera, then the home page | Who he is. Atlantysm Season 0 is a game on Zama's FHEVM, live on Sepolia: every crystal is an NFT whose element, level and MANA only its owner can read. |
| 0:20–0:45 | The README's "Why the game needs FHE" | On a transparent chain nobody accepts a duel they can see they will lose. Encrypted, a duel is deduction and nerve, and `Garden` computes on two players' secrets without anyone seeing both, its builders included. |
| 0:45–1:10 | *I tuoi cristalli* with A | A crystal is sealed until its owner clicks *Decifra*. The wallet signs a permit, not a transaction, and the element, level and MANA appear. Switching to B makes them disappear. |
| 1:10–1:30 | *Sali* on crystal 1, then the events tab | The choice is encrypted in the browser and sent with its proof. Only the owner learns whether the crystal rose; the chain shows an `Attuned` event with nothing else, the same for a rise, a refused rise and a hold. |
| 1:30–2:15 | *L'Arena*: A opens a lobby with a stake of 10; B joins and fights; *Pubblica il risultato* | The stake is public, the crystals are not. The duel is computed on ciphertexts the moment B joins. Publishing asks Zama's KMS to decrypt the winner, and `Garden` checks its proof before counting it. Decrypting each crystal shows the stake moved. |
| 2:15–2:40 | *Classifica*: season 3 among those to close, *Chiudi la stagione*; then *Decifra* on crystal 1 | Anyone can close a season an hour after it ends. Closing season 3 pays its centre to the top three in encrypted shares: crystal 1's MANA grows, and nobody else can read by how much. |
| 2:40–3:00 | Alessio on camera, then the README's tests | One immutable contract with no admin; every branch on a secret is an encrypted `select`, so every path looks the same; 161 Foundry tests with privacy and fuzzed conservation, and a full round played on Sepolia against the real KMS. Where to play. |

If the ranking page is not live, close season 3 from a terminal before that piece is recorded, and show its
`SeasonClosed` event in the events tab instead.
