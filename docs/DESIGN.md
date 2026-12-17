# Atlantysm — Visual identity

> Season 0, T11. Every page of `packages/app` follows it. The values live in
> [`packages/app/src/styles/tokens.css`](../packages/app/src/styles/tokens.css); this document says what they are for.
> A page that needs something this document lacks adds it here and to the tokens in the same pull request.

![The home view on a desktop](assets/design/home-desktop.png)

## 1. The direction

**The white garden of the banner** ([`assets/banner.jpg`](assets/banner.jpg)). A garden under a glass roof, drawn in
one ultramarine line over white, with pale washes of sky, lavender and mint; small round white tables; the Monolith at
the centre, under an arch, over a round plinth.

The app keeps that and adds one rule: **colour means energy.** The interface itself is white, ink and pale glass.
Strong colour appears only where the game's energy is, in the three elements and in the Monolith, so a colour on a
page always says something.

- One line for everything drawn: the banner's ultramarine (`--color-line`), the same width at every size.
- Flat fills, as in the banner: no gradients, no glows, no textures.
- Cards are the banner's small white tables: white, round, standing on the page with a short cool shadow.
- Light only. The garden is white by design, so there is no dark theme.

## 2. Palette

| Role | Tokens | Rule |
|---|---|---|
| The garden | `--color-paper`, `--color-surface`, `--color-surface-sunk` | Paper is the page, surface the cards, sunk the fields. |
| Washes | `--color-glass`, `--color-sky`, `--color-lavender`, `--color-mint` | Sampled from the banner. Backgrounds and art only, never text. |
| Ink | `--color-ink`, `--color-ink-soft` | Text: 13.7:1 and 6.9:1 on paper. |
| Line | `--color-line`, `--color-line-soft`, `--color-hairline` | The art's outline (9.3:1); a control's border (3.3:1); decoration only. |
| Action | `--color-action`, `--color-action-hover`, `--color-on-action` | One action colour, the line itself. |
| Focus | `--color-focus` | A 3px ring, 2px off the control. |
| Waiting | `--color-pending`, `--color-pending-tint` | Violet, always with the words of what is awaited. |
| Errors | `--color-danger`, `--color-danger-tint` | Raspberry, away from Fire's coral, always with words and a `!` mark. |
| Elements | `--fire-*`, `--earth-*`, `--water-*` | Reserved: nothing else uses these hues. |
| Sealed | `--sealed-*` | Frosted glass, no element's colour. |
| The Monolith | `--monolith-*` | The banner's own four facets. |

Each element has six steps: `tint` (the background of a card about it), `glint`, `light`, `base` and `deep` (the
facets of its crystal, from the lit face to the one in shadow), and `text` (its name in its colour, 5.5:1 or more on
white and on its tint).

- **Warm means Fire.** The banner's peach is left out: on a page, a warm hue is Fire's.
- **Colour is never the only sign.** An element always comes with its solid or its sign and its name; an error with
  its mark and its words; a waiting state with its words.
- Every text colour passes WCAG AA on the backgrounds it is used on; the ratios are noted next to each token.

## 3. Type

| Face | For | Tokens |
|---|---|---|
| **Marcellus** | Names and titles: the wordmark, headings, the names of places. Flared capitals cut like an inscription: the garden's columns. One weight. | `--font-display` |
| **Manrope** | Everything read, counted or pressed: text, figures, labels, buttons. Variable, 200 to 800. | `--font-body` |
| System monospace | Addresses and hashes. | `--font-mono` |

- Both faces are served by the app (`src/assets/fonts`, Latin subset, under the SIL Open Font License 1.1). A font
  CDN would tell a third party who plays, and the page is cross-origin isolated (`SEASON0.md` §4, On Vercel), which
  turns away any cross-origin resource that is neither a CORS fetch nor loaded without cookies.
- **Figures are set in Manrope**, with tabular numerals: Marcellus draws its 1 like a capital I. A number inside a
  title goes in `.figure` (`Cristallo <span className="figure">n. 1</span>`), or the title reads "n. I".
- The wordmark is ATLANTYSM in Marcellus capitals, spaced 0.16em, after the Monolith's sign.
- Labels above titles and values (`.eyebrow`) are small capitals, spaced 0.14em.
- Sizes: `--text-xs` to `--text-xl` are fixed; `--text-2xl` to `--text-4xl` grow with the viewport between their
  phone and desktop sizes. Body text is `--text-md` at `--leading-body`; prose stops at `--measure`.
- Copy is Italian (CLAUDE.md), and headings are in sentence case.

## 4. Space and shape

- A 4px scale, `--space-1` (4px) to `--space-9` (96px). Sections are `--space-section` apart: 48px on a phone, 96px
  on a desktop.
- The page is at most `--page-width` (72rem) wide, with a `--gutter` of 16px on a phone and 32px on a desktop.
  Layouts are designed at 390px and at 1440px.
- **Cards** (`.card`): white, a hairline border, `--radius-lg`, `--shadow-card`. Anything that stands on its own is a
  card: a crystal, a lobby, a duel, a figure.
- **Buttons are pills.** The main action is filled with the line's ink, and a card has at most one. Other actions are
  `.secondary`: white, drawn with the line. A button waiting on the wallet or the chain is disabled, and its label says
  what it waits for.
- **Figures** (`.stats`, `.stat`, `<Stat />`): a small label, the value large in Manrope, a note under it. A unit
  beside a number is set small (`<Figure />`: "0,02 ETH", "2 g 4 h"), so that a countdown fits a figure's card. A page
  arranges its figures in a grid of its own: the Monolith's two by two wherever each has room for a countdown on one
  line, the Classifica's three in a row, and one under the other on a phone.
- **A page's opening** (`.page-intro`): the place as a label, the page's title, and a lead that says what the page is
  for. The home view has the Monolith instead.
- **A card's controls** (`.actions`): the main action first, then the others; what they have to say (waiting, an error,
  what an action did) runs on its own line below them.
- **Fields** (`.field`): a label above the control, the control in the garden's sunk well (`--color-surface-sunk`),
  drawn with a control's line (`--color-line-soft`, 3.3:1), as tall as a button. A choice is a `<select>`, a number an
  `<input type="number">` with tabular figures. A value the page refuses is said in words below the button, as an
  error, before the wallet is asked anything.
- **The places** are in the header, after the wordmark (`.site-nav`), each as it gets its page. The page in view is
  underlined with the line. On a phone they take a row of their own under the wordmark and the wallet.

## 5. The crystals

Each element is the solid Plato gives it in the *Timaeus*, the dialogue that also tells of Atlantis.

| Element | Solid | Sign | Colour | Beats | Garden's value |
|---|---|---|---|---|---|
| Fuoco | Tetrahedron | △ | Coral | Terra | 0 |
| Terra | Cube | ▽ crossed | Jade | Acqua | 1 |
| Acqua | Icosahedron | ▽ | Azure | Fuoco | 2 |
| *Velato* | Dodecahedron | none | Frosted glass | — | — |

- **Sealed is a shape of its own.** A crystal whose secrets the viewer cannot read is the dodecahedron, the solid the
  Pythagoreans are said to have kept secret. Its shape says nothing of its element, and the element's solid appears
  only to whoever decrypts it (SEASON0.md §4). Every other player's crystal is shown sealed, and so is the player's own
  until it is decrypted.
- One drawing per solid: an orthographic three-quarter view, back faces dropped, each face toned by its angle to a
  light above, left and in front. The element changes the facets' colours, never the drawing.
- `<Crystal kind="fire" | "earth" | "water" | "sealed" size={…} />` draws one; it is decorative unless given a `label`.
  It holds from 28px to 240px.
- `<ElementTag element={…} />` writes an element anywhere: its sign and its name, in its colour, on its tint. Use it
  rather than the bare name. A sealed crystal's name is *Velato*, in the same pill drawn in frosted glass
  (`.sealed-tag`).
- `.crystal-stage` (with `--fire`, `--earth`, `--water` or `--sealed`) sets a crystal on its own tinted stage over a flat
  shadow: the element cards of the home view, the forge, and every crystal card.
- `src/elements.ts` keeps Garden's order (`Garden.sol`: 0 Fire, 1 Earth, 2 Water), in which each element beats the
  next, and the Italian names with their articles ("batte la Terra", "perde con l'Acqua").

### The player's crystals

`<CrystalCard />` (T12, T13) is a crystal of the player's, on one card:
- its stage and number, then *Velato* or its element;
- three facts in sunk wells: the level (of the maximum), the MANA, and the public record of duels. A secret the player
  has not decrypted reads *cifrato*, in italic soft ink, never an empty value;
- the main action: *Decifra* while it is sealed, *Sali* in the Santuario once it is not, with *Resta* beside it;
- *Frantuma* last, under a hairline, which asks again before it goes. While the question is open its answer is the
  card's only main action: *Sali* or *Decifra* step back to the white pill, disabled.

When the button the player pressed goes away (*Decifra* once the values are shown, a crystal shattered), the focus
moves to the card's title or the list's, and what happened is said in a region a screen reader reads out.

What an attunement did is said in words on the garden's glass (`.sanctuary__outcome`): only the owner sees it. The
forge is a card of its own above the crystals, with the sealed crystal on its stage, since a new crystal's element is
a secret until it is decrypted.

### In the Arena

The Arena (T14) names crystals with `<CrystalChip />`: a small stage, the crystal's number, and *Velato* or its
element. It shows an element only to an account that has decrypted it in this session, on the page of its crystals,
so every other player's crystal is the dodecahedron. Its note says whose it is and what it did: "tuo · è entrato",
"ha vinto".

- **A lobby** (`<LobbyCard />`) is a card: its number, the crystal waiting in it, the stake and the crystal's published
  results in sunk wells (`.arena-facts`). The player's own says *La tua sfida* on the glass, in small capitals, and
  offers *Annulla la sfida* only once its timeout has passed, saying until then from when. Another player's offers
  *Entra nella sfida* to a player with a crystal that is not waiting, and says otherwise what is missing. It asks which
  crystal first, under a hairline, with *Combatti* and *Indietro*: the duel is fought at once.
- **A duel** (`<DuelCard />`) is a card: its season as the label, its number, the two crystals face to face with
  *contro* between them, and the stake. While its result waits, a line under a hairline says until when it counts for
  its season, with a `<time>` that holds the exact second, and *Pubblica il risultato*. Once published, who won is said
  on the glass (`.duel-card__outcome`), from the player's side when one of the crystals is its own.
- **Opening a lobby** (`<OpenLobby />`) is a card of its own above the lobbies, as the forge is above the crystals.
- **What could not be read** is said once at the top of the page, in one alert with *Riprova*, and the cards that wait
  on it stop saying that they wait. When a card leaves its list with the button the player pressed (a lobby joined or
  cancelled, someone else's duel published), the focus goes to the list's title; when opening a lobby takes the
  player's last free crystal, to the title of *Apri una sfida*.
- **Times** are written in the player's time zone, to the minute, after "prima delle" or "dalle": "12:34 di domenica
  13 dicembre (CET)" (`formatMoment`). A deadline is rounded down and a start up, so that the words are never too late
  or too early. Durations come from Garden in the largest unit that says them exactly: "24 ore", "1 ora".

### In the Classifica

The Classifica (T15) opens on the season in progress, said in three figures: its number, the countdown to its end and
the countdown to the deadline for its results, each over its moment (`<SeasonClock />`). Under them, the season's card
beside the player's own crystals; then the seasons to close, and the past ones, each list on its cards.

- **A countdown** (`<Countdown />`) is a figure with its two largest units, "2 g 4 h" or "23 h 57 min", and "< 1 min" at
  the end; a screen reader gets the words, "tra 2 giorni, 4 ore e 13 minuti". It is counted by the chain's time, to the
  minute and rounded down (`formatRemaining`), and moves when the page reads that time again: nothing ticks.
- **A season** (`<SeasonCard />`) is a card: where it stands as the label (*In corso*, *Finita*, *Da chiudere*,
  *Chiusa*), its number, and its top three.
- **The top three** (`<Podium />`) are numbered I, II and III in Marcellus, like the places of the home view. Each is a
  `<CrystalChip />` whose note says the wins that count, after *tuo* for a crystal of the viewer's: "tuo · 1
  vittoria". A place nobody took reads *nessun cristallo*; a season no result counts for says so in a sentence, in the
  podium's place.
- **Closing.** A season whose results still count says until when, under a hairline, with the time left and the way to
  the Arena. One with a final ranking offers *Chiudi la stagione* there: the card's main action when the close pays a
  top three, a white pill when the season has none. When the card leaves for the past seasons with the button the
  player pressed, the focus goes to that list's title, and the notice says what the close did.
- **The player's crystals** are a card of their own, *I tuoi cristalli*: each as a chip whose note is its score in the
  season, and its place when it holds one: "1 vittoria, 0 sconfitte · primo in classifica".

## 6. The Monolith

The octahedron, the solid the *Timaeus* gives to air, stretched upright and turned a little, so that it reads as a
crystal rather than a logo. Its four faces keep the banner's colours. It floats over the banner's round plinth, banded
with small triangles, under the arch of the garden. A dotted orbit with three spheres stands for the charges the
crystals leave in it (RULES.md §1).

- `<Monolith label="…" />` is the home view's art. `<MonolithSign />` is the crystal alone, beside the wordmark.
- Under the Monolith's words stand its four figures, the state of the world (`<World />`, T15): the live crystals,
  the charges held, the season in progress and the countdown to its end.
- `public/favicon.svg` is the same crystal, with the tokens' colours written out, since a favicon sees no CSS.

## 7. States and motion

- **Waiting is a state** (SEASON0.md §4): `.pending`, violet text that says what is awaited ("Attesa della
  decifratura…"). A button that waits says what for in its own label, disabled: "Conferma nel wallet…", "Attesa del
  blocco…", "Firma il permesso nel wallet…".
- **What is done** is said once, on the garden's glass, in a region that a screen reader reads out (`<Notices />`): a
  crystal forged, a crystal shattered. No colour of its own: colour means energy.
- **Errors are shown, not swallowed**: `role="alert"` draws them in raspberry with a `!` mark. Say what failed and what
  to do, in Italian.
- **Motion:** none, beyond quick colour changes on hover and focus (`--duration-quick`). Nothing loops, and reduced
  motion turns even those off.

## 8. Copy

- Italian, in the words of `RULES.md` wherever it already says the thing.
- Never claim more secrecy than `RULES.md` §3 and §9 give: previous owners keep knowing the element, a duel publishes
  who won and who lost.
- No parameter of a deployment (the charge, the stakes, the shares, the season's length) is written into the copy:
  Garden is immutable, but another deployment may change them, so a page that states one reads it from Garden.

## 9. Where things are

| Path | What |
|---|---|
| `packages/app/src/styles/tokens.css` | Every colour, size, space, radius, shadow and duration. |
| `packages/app/src/styles/fonts.css` | The two faces. |
| `packages/app/src/styles/base.css` | The page, text, cards, buttons, focus and states every page shares. |
| `packages/app/src/components/` | `Crystal`, `ElementTag`, `Monolith`, `Header`, `Footer`, `Forge`, `CrystalCard`, `Notices`, the Arena's `CrystalChip`, `OpenLobby`, `LobbyCard` and `DuelCard`, and the Classifica's `SeasonCard` and `Podium`, each with its stylesheet; `Stat` (figures, countdowns and moments), `World` (the Monolith's figures) and `Unread` (what a page could not read). |
| `packages/app/src/pages/Home.tsx` | The home view, which shows all of the above. |
| `packages/app/src/pages/Crystals.tsx` | The player's crystals: La Forgia and the Santuario (T12, T13). |
| `packages/app/src/pages/Arena.tsx` | L'Arena: lobbies, the player's duels and the results waiting to be published (T14). |
| `packages/app/src/pages/Ranking.tsx` | Classifica: the season in progress, the seasons to close and the past ones (T15). |

## 10. Reference images

The home view at 390px, and the tokens and components on one sheet, as of T11. T15 has since filled the home with the
state of the world, four figures under the Monolith's words; these images, and the one that opens this document, keep
the direction they started from.

<p>
  <img src="assets/design/home-mobile.png" alt="The home view on a phone" width="300">
  <img src="assets/design/specimen.png" alt="Palette, type, crystals and controls" width="520">
</p>
