import { useQueryClient } from "@tanstack/react-query";
import { useZamaSDK } from "@zama-fhe/react-sdk";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Address } from "viem";
import { useConfig } from "wagmi";
import { ELEMENTS, ELEMENT_NAMES, type Element } from "../elements";
import { gardenAddress } from "../env";
import { counted, describeError, formatCount, formatEth, isRejection, fragment, revertName } from "../format";
import { writeProblem } from "../garden/errors";
import {
  gardenKeys,
  readFromBlock,
  useCrystal,
  useListUpdates,
  useRefreshCrystal,
  type CrystalState,
  type GardenParams,
} from "../garden/reads";
import { sendToGarden, type WriteStep } from "../garden/write";
import { Link, PATHS } from "../router";
import { PermitNeededError, ScopeChangedError, useSecrets, type RevealStep } from "../secrets";
import { Crystal } from "./Crystal";
import { ElementTag } from "./ElementTag";
import "./CrystalCard.css";

/** A crystal's secrets, once its owner has decrypted them, for the handles it has now. */
interface Revealed {
  element: Element;
  level: number;
  /** The balance as of the latest read: the credited MANA plus what has accrued since (SEASON0.md §2.4, T03). */
  mana: bigint;
}

type RevealState = { step: "idle" } | RevealStep | { step: "failed"; error: Error };

type AttuneState =
  | { step: "idle" }
  | { step: "encrypting" | WriteStep | "reading"; rise: boolean }
  | { step: "revealing"; rise: boolean; reveal: RevealStep }
  | { step: "done"; outcome: string }
  | { step: "failed"; error: Error; mined: false }
  /**
   * The attunement is on chain, and only reading its result failed. What it needs to say what happened is kept, so
   * that the next decryption of the crystal can say it.
   */
  | {
      step: "failed";
      error: Error;
      mined: true;
      rise: boolean;
      levelBefore: number;
      handlesBefore: CrystalState["handles"];
    };

type ShatterState = { step: "idle" } | { step: "asking" } | { step: WriteStep } | { step: "failed"; error: Error };

/**
 * One of the player's crystals: sealed until the player decrypts it, then its element, level and MANA, the Santuario
 * (RULES.md §6) and the way to shatter it (§4).
 *
 * The values shown are the ones decrypted for the crystal's current handles. When Garden gives it new ones, the card
 * reads them again in the quiet mode, which never opens the wallet (`secrets.tsx`); without a permit it offers
 * *Decifra di nuovo*.
 */
export function CrystalCard({
  tokenId,
  owner,
  params,
  onRetryParams,
  onShattered,
}: {
  tokenId: bigint;
  owner: Address;
  params: GardenParams | undefined;
  /** Set when reading Garden's parameters failed: the card says so, and offers to read them again. */
  onRetryParams: (() => void) | undefined;
  onShattered: (tokenId: bigint, text: string) => void;
}) {
  const crystal = useCrystal(tokenId);
  const queryClient = useQueryClient();
  const headingId = `cristallo-${tokenId}`;

  // A crystal shattered or sold since the list was read: the list is read again, and the card goes with it.
  const gone = crystal.isError && revertName(crystal.error) === "ERC721NonexistentToken";
  const sold = crystal.data !== undefined && crystal.data.owner.toLowerCase() !== owner.toLowerCase();
  useEffect(() => {
    if (gone || sold) void queryClient.invalidateQueries({ queryKey: gardenKeys.crystals(owner) });
  }, [gone, sold, owner, queryClient]);

  if (crystal.isPending || gone || sold) {
    return (
      <article className="card crystal-card" aria-labelledby={headingId}>
        <Head headingId={headingId} tokenId={tokenId} kind="sealed" />
        <p className="pending">
          {gone
            ? "Il cristallo non esiste più: aggiornamento dell'elenco…"
            : sold
              ? "Il cristallo non è più tuo: aggiornamento dell'elenco…"
              : "Lettura del cristallo…"}
        </p>
      </article>
    );
  }
  // Only a first read that failed has nothing to show. A later read that fails keeps the card and what it is doing,
  // and says so inside it (`readError`).
  if (crystal.isLoadingError) {
    return (
      <article className="card crystal-card" aria-labelledby={headingId}>
        <Head headingId={headingId} tokenId={tokenId} kind="sealed" />
        <div className="actions">
          <p role="alert">Lettura del cristallo non riuscita: {fragment(describeError(crystal.error))}.</p>
          <button type="button" className="secondary" onClick={() => void crystal.refetch()}>
            Riprova
          </button>
        </div>
      </article>
    );
  }
  return (
    <CrystalBody
      state={crystal.data}
      readError={crystal.isError ? crystal.error : undefined}
      onRetryRead={() => void crystal.refetch()}
      owner={owner}
      params={params}
      onRetryParams={onRetryParams}
      tokenId={tokenId}
      headingId={headingId}
      onShattered={onShattered}
    />
  );
}

function CrystalBody({
  state,
  readError,
  onRetryRead,
  owner,
  params,
  onRetryParams,
  tokenId,
  headingId,
  onShattered,
}: {
  state: CrystalState;
  readError: Error | undefined;
  onRetryRead: () => void;
  owner: Address;
  params: GardenParams | undefined;
  onRetryParams: (() => void) | undefined;
  tokenId: bigint;
  headingId: string;
  onShattered: (tokenId: bigint, text: string) => void;
}) {
  const secrets = useSecrets();
  const sdk = useZamaSDK();
  const config = useConfig();
  const refresh = useRefreshCrystal();
  const list = useListUpdates();
  const [reveal, setReveal] = useState<RevealState>({ step: "idle" });
  const [attune, setAttune] = useState<AttuneState>({ step: "idle" });
  const [shatter, setShatter] = useState<ShatterState>({ step: "idle" });
  // What a screen reader is told once a decryption ends, from a region that is always there: the button that was
  // pressed goes away with the sealed state.
  const [said, setSaid] = useState("");
  const article = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const shatterButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);

  const { handles } = state;
  const element = secrets.value(handles.element);
  const level = secrets.value(handles.level);
  const mana = secrets.value(handles.mana);
  // Garden draws the element as 0, 1 or 2 (`rem(draw, 3)`), in the order of `ELEMENTS`.
  const elementName = element !== undefined ? ELEMENTS[Number(element)] : undefined;
  const current: Revealed | undefined =
    elementName !== undefined && level !== undefined && mana !== undefined
      ? { element: elementName, level: Number(level), mana: mana + state.pendingMana }
      : undefined;
  // Decrypted before, and given new handles since: by an attunement, a duel or a season's prize.
  const stale = current === undefined && element !== undefined;

  const revealing = reveal.step === "permit" || reveal.step === "decrypting" || reveal.step === "waiting";
  const attuning = attune.step !== "idle" && attune.step !== "done" && attune.step !== "failed";
  const shattering = shatter.step === "checking" || shatter.step === "confirming" || shatter.step === "mining";
  // While the shatter question is open nothing else starts, and its answer is the card's only main action.
  const asking = shatter.step === "asking" || shattering;
  const busy = revealing || attuning || asking;

  // While an attunement waits for its new values, the card keeps showing the ones it was chosen on, so that the
  // Santuario and its pending state stay in view. Only then: any other time, what is shown is what the current handles
  // hold. The card belongs to one owner, and goes away when the account changes (pages/Crystals.tsx).
  const chosenOn = useRef<Revealed>();
  if (current) chosenOn.current = current;
  const revealed = current ?? (attuning ? chosenOn.current : undefined);

  /**
   * Decrypts the crystal's three values. `interactive` when the player clicked: the wallet may be asked for a permit.
   * `quiet` when the card reads again a crystal decrypted before: never.
   */
  // One action at a time on a card. The disabled buttons stop a second click once React has drawn them, which can come
  // after a second click in the same task: this guard does not wait for that.
  const acting = useRef(false);

  /**
   * Moves the focus to the card's title when the button the player pressed has gone away, but only if the player is
   * still on this card: a decryption that waited may end after the player went elsewhere.
   */
  function focusTitle(): void {
    const focused = document.activeElement;
    if (focused === null || focused === document.body || article.current?.contains(focused)) heading.current?.focus();
  }

  async function decrypt(mode: "interactive" | "quiet"): Promise<void> {
    if (acting.current) return;
    acting.current = true;
    const session = secrets.begin();
    setReveal({ step: "decrypting" });
    try {
      // Read the crystal again first. The SDK asks the wallet for a permit before it checks who may decrypt, so a
      // crystal sold since the last read would cost the player a signature for nothing; and its handles may be newer.
      const fresh = await refresh(tokenId);
      if (fresh.owner.toLowerCase() !== owner.toLowerCase()) throw new Error("il cristallo non è più tuo");
      const { element, level, mana } = fresh.handles;
      const values = await secrets.reveal(session, [element, level, mana], setReveal, mode);
      setReveal({ step: "idle" });
      const credited = values.get(mana);
      const decrypted = describeValues(
        values.get(element),
        values.get(level),
        credited !== undefined ? credited + fresh.pendingMana : undefined,
      );
      // An attunement whose result could not be read is said now, from the level before it and the one read.
      setAttune((now) =>
        now.step === "failed" && now.mined && now.handlesBefore.level !== level
          ? { step: "done", outcome: outcome(now.rise, now.levelBefore, Number(values.get(level)), params) }
          : now,
      );
      if (mode === "interactive") {
        setSaid(`Cristallo n. ${formatCount(tokenId)} decifrato: ${decrypted}.`);
        focusTitle();
      }
    } catch (error) {
      const quietly = error instanceof ScopeChangedError || error instanceof PermitNeededError;
      setReveal(quietly ? { step: "idle" } : { step: "failed", error: asError(error) });
    } finally {
      acting.current = false;
    }
  }

  // New handles for a crystal already decrypted: read them again without asking, once per set of handles, so that a
  // failure is shown rather than tried for ever.
  const refreshed = useRef<string>();
  useEffect(() => {
    if (!stale || busy) return;
    const key = `${handles.level}:${handles.mana}`;
    if (refreshed.current === key) return;
    refreshed.current = key;
    void decrypt("quiet");
    // `decrypt` reads the handles of this render, which the key above follows.
  }, [stale, busy, handles.level, handles.mana]);

  async function attuneWith(rise: boolean): Promise<void> {
    if (!revealed || gardenAddress === undefined || acting.current) return;
    acting.current = true;
    const session = secrets.begin();
    const before = { level: revealed.level, handles };
    let mined = false;
    try {
      // A fresh encryption every time: Garden refuses an input it has already accepted (SEASON0.md §4, Inputs).
      setAttune({ step: "encrypting", rise });
      const { encryptedValues, inputProof } = await sdk.encrypt({
        values: [{ value: rise, type: "ebool" }],
        contractAddress: gardenAddress,
        userAddress: owner,
      });
      const choice = encryptedValues[0];
      if (!choice) throw new Error("l'SDK non ha restituito la scelta cifrata");

      const receipt = await sendToGarden(
        config,
        gardenAddress,
        owner,
        { functionName: "attune", args: [tokenId, choice, inputProof] },
        (step) => setAttune({ step, rise }),
      );
      mined = true;

      // Read from the receipt's block on: a node behind it would still give the old handles, which decrypt to the old
      // values. The attunement always gives the level and the MANA new handles (SEASON0.md §2.2), whatever happened.
      setAttune({ step: "reading", rise });
      readFromBlock(gardenKeys.crystal(tokenId), receipt.blockNumber);
      const after = await refresh(tokenId);
      if (after.handles.level === before.handles.level || after.handles.mana === before.handles.mana) {
        throw new Error("il nodo mostra ancora i valori di prima");
      }
      const values = await secrets.reveal(session, [after.handles.level, after.handles.mana], (reveal) =>
        setAttune({ step: "revealing", rise, reveal }),
      );
      const newLevel = Number(values.get(after.handles.level));
      setAttune({ step: "done", outcome: outcome(rise, before.level, newLevel, params) });
    } catch (error) {
      if (error instanceof ScopeChangedError) {
        setAttune({ step: "idle" });
      } else if (mined) {
        // The values the choice was made on are gone with the Santuario, and with them the pressed button.
        focusTitle();
        setAttune({
          step: "failed",
          error: asError(error),
          mined: true,
          rise,
          levelBefore: before.level,
          handlesBefore: before.handles,
        });
      } else {
        setAttune({ step: "failed", error: asError(error), mined: false });
      }
    } finally {
      acting.current = false;
    }
  }

  async function shatterIt(): Promise<void> {
    if (gardenAddress === undefined || acting.current) return;
    acting.current = true;
    try {
      const receipt = await sendToGarden(
        config,
        gardenAddress,
        owner,
        { functionName: "shatter", args: [tokenId] },
        (step) => setShatter({ step }),
      );
      const charge = params ? `, ${formatEth(params.charge)},` : "";
      onShattered(
        tokenId,
        `Il cristallo n. ${formatCount(tokenId)} è andato in frantumi: la carica${charge} è tornata a te.`,
      );
      // The receipt is the authority: the card leaves the list now, whatever the endpoint answers next.
      await list.shattered(owner, tokenId, receipt.blockNumber);
    } catch (error) {
      setShatter({ step: "failed", error: asError(error) });
    } finally {
      acting.current = false;
    }
  }

  // Keep the focus where the player is: on the question's Annulla when it opens, back on Frantuma when it closes,
  // whether by Annulla or by a shatter that failed.
  const wasAsking = useRef(false);
  useEffect(() => {
    if (shatter.step === "asking") cancelButton.current?.focus();
    else if (!asking && wasAsking.current) shatterButton.current?.focus();
    wasAsking.current = asking;
  }, [shatter.step, asking]);

  // What the status region said was true of the handles it was read for: once they change, it is gone, and it goes
  // anyway once a screen reader has had time to read it.
  useEffect(() => setSaid(""), [handles.level, handles.mana]);
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(""), 10_000);
    return () => clearTimeout(timer);
  }, [said]);

  // An attunement on chain whose new values the endpoint has not shown yet: the card still holds the values it was
  // chosen on, and another choice made on them would be judged against the wrong level. The Santuario waits for the
  // next read, which comes from the attunement's block on (`readFromBlock`).
  const awaitingResult = attune.step === "failed" && attune.mined && attune.handlesBefore.level === handles.level;

  const waiting = state.openLobby !== 0n;

  return (
    <article ref={article} className="card crystal-card" aria-labelledby={headingId}>
      <Head headingId={headingId} tokenId={tokenId} kind={revealed?.element ?? "sealed"} heading={heading}>
        {revealed ? <ElementTag element={revealed.element} /> : <span className="sealed-tag">Velato</span>}
      </Head>
      <p className="visually-hidden" role="status">
        {said}
      </p>

      <dl className="crystal-facts">
        <div>
          <dt>Livello</dt>
          <dd>
            {revealed ? (
              params ? (
                `${revealed.level} di ${params.maxLevel}`
              ) : (
                revealed.level
              )
            ) : (
              <span className="crystal-facts__sealed">cifrato</span>
            )}
          </dd>
        </div>
        <div>
          <dt>MANA</dt>
          <dd>{revealed ? formatCount(revealed.mana) : <span className="crystal-facts__sealed">cifrato</span>}</dd>
        </div>
        <div>
          <dt>Duelli</dt>
          <dd>
            {state.wins + state.losses === 0
              ? "nessuno"
              : `${counted(state.wins, "vittoria", "vittorie")}, ${counted(state.losses, "sconfitta", "sconfitte")}`}
          </dd>
        </div>
      </dl>

      {waiting && (
        <p className="crystal-card__note">
          Aspetta nell'<Link to={PATHS.arena}>Arena</Link>, nella sfida n. {formatCount(state.openLobby)}: finché la
          sfida è aperta non si può frantumare né cedere.
        </p>
      )}
      {readError && (
        <div className="actions">
          <p role="alert">
            Il cristallo non si è potuto leggere di nuovo: {fragment(describeError(readError))}. I valori qui sopra sono
            quelli dell'ultima lettura.
          </p>
          <button type="button" className="secondary" onClick={onRetryRead}>
            Riprova
          </button>
        </div>
      )}

      {!revealed && (
        <div className="actions" aria-live="polite">
          <button
            type="button"
            className={asking ? "secondary" : undefined}
            onClick={() => void decrypt("interactive")}
            disabled={busy}
          >
            {reveal.step === "permit"
              ? "Firma il permesso nel wallet…"
              : reveal.step === "decrypting"
                ? "Decifratura…"
                : reveal.step === "waiting"
                  ? "Attesa della decifratura…"
                  : stale
                    ? "Decifra di nuovo"
                    : "Decifra"}
          </button>
          {reveal.step === "waiting" && (
            <p className="pending">Il valore non è ancora pronto: nuovo tentativo tra {reveal.seconds} s.</p>
          )}
          {stale && reveal.step === "idle" && attune.step !== "failed" && (
            <p className="muted">I valori del cristallo sono cambiati da quando li hai decifrati.</p>
          )}
          {reveal.step === "failed" && <p role="alert">{revealProblem(reveal.error)}</p>}
          {attune.step === "failed" && attune.mined && <p role="alert">{attuneProblem(attune.error, "sealed")}</p>}
        </div>
      )}

      {revealed && (
        <Sanctuary
          revealed={revealed}
          params={params}
          onRetryParams={onRetryParams}
          state={attune}
          disabled={busy || awaitingResult}
          quiet={asking}
          onAttune={(rise) => void attuneWith(rise)}
        />
      )}

      <footer className="crystal-card__footer" aria-live="polite">
        {asking ? (
          <div className="shatter-confirm">
            <p>
              Frantumare il cristallo n. {formatCount(tokenId)}? La carica
              {params ? `, ${formatEth(params.charge)},` : ""} torna a te, e il MANA che gli resta va al centro della
              stagione in corso. Non si torna indietro.
            </p>
            <div className="actions">
              <button type="button" onClick={() => void shatterIt()} disabled={shattering}>
                {shatter.step === "checking"
                  ? "Verifica…"
                  : shatter.step === "confirming"
                    ? "Conferma nel wallet…"
                    : shatter.step === "mining"
                      ? "Frantumazione: attesa del blocco…"
                      : "Frantuma"}
              </button>
              <button
                ref={cancelButton}
                type="button"
                className="secondary"
                onClick={() => setShatter({ step: "idle" })}
                disabled={shattering}
              >
                Annulla
              </button>
            </div>
          </div>
        ) : (
          <div className="actions">
            <button
              ref={shatterButton}
              type="button"
              className="secondary"
              onClick={() => setShatter({ step: "asking" })}
              disabled={busy || waiting}
            >
              Frantuma
            </button>
            {shatter.step === "failed" && (
              <p role="alert">{writeProblem("Frantumazione non riuscita", shatter.error, { costs: "il gas" })}</p>
            )}
          </div>
        )}
      </footer>
    </article>
  );
}

/** The crystal on its stage, its number, and what is known of its element. */
function Head({
  headingId,
  tokenId,
  kind,
  heading,
  children,
}: {
  headingId: string;
  tokenId: bigint;
  kind: Element | "sealed";
  heading?: RefObject<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  return (
    <div className="crystal-card__head">
      <div className={`crystal-card__stage crystal-stage crystal-stage--${kind}`}>
        <Crystal kind={kind} size={72} />
      </div>
      <div className="crystal-card__name">
        {/* Focused after a decryption, so that the player stays on the card whose values just appeared. */}
        <h3 id={headingId} ref={heading} tabIndex={-1}>
          Cristallo <span className="figure">n. {formatCount(tokenId)}</span>
        </h3>
        {children}
      </div>
    </div>
  );
}

/**
 * The Santuario (RULES.md §6): rise or hold, chosen in secret. The cost of the next level is the owner's to know, and is
 * shown from the decrypted level; a rise that MANA does not cover, or above the maximum, is refused by Garden, and from
 * outside looks the same as a hold.
 */
function Sanctuary({
  revealed,
  params,
  onRetryParams,
  state,
  disabled,
  quiet,
  onAttune,
}: {
  revealed: Revealed;
  params: GardenParams | undefined;
  onRetryParams: (() => void) | undefined;
  state: AttuneState;
  disabled: boolean;
  /** Another question holds the card's main action (shattering): *Sali* steps back. */
  quiet: boolean;
  onAttune: (rise: boolean) => void;
}) {
  const cost = params ? params.levelCost * BigInt(revealed.level) ** 2n : undefined;
  const atMax = params !== undefined && revealed.level >= params.maxLevel;
  const pendingRise = "rise" in state && state.step !== "failed" ? state.rise : undefined;

  return (
    <div className="sanctuary">
      <h4 className="eyebrow">Santuario</h4>
      <p>
        {(!params || cost === undefined) && onRetryParams ? (
          <span role="alert">Lettura dei costi dal Garden non riuscita.</span>
        ) : !params || cost === undefined ? (
          <span className="pending">Lettura dei costi…</span>
        ) : atMax ? (
          <>Il cristallo è al livello massimo: una salita sarebbe rifiutata.</>
        ) : (
          <>
            Salire al livello {revealed.level + 1} costa {formatCount(cost)} MANA.
            {revealed.mana < cost && <> Ne ha {formatCount(revealed.mana)}: per ora una salita sarebbe rifiutata.</>}
          </>
        )}
      </p>
      {!params && onRetryParams && (
        <div className="actions">
          <button type="button" className="secondary" onClick={onRetryParams}>
            Riprova
          </button>
        </div>
      )}
      <div className="actions" aria-live="polite">
        <button
          type="button"
          className={quiet ? "secondary" : undefined}
          onClick={() => onAttune(true)}
          disabled={disabled}
        >
          {pendingRise === true ? stepLabel(state) : "Sali"}
        </button>
        <button type="button" className="secondary" onClick={() => onAttune(false)} disabled={disabled}>
          {pendingRise === false ? stepLabel(state) : "Resta"}
        </button>
        {state.step === "revealing" && state.reveal.step === "waiting" && (
          <p className="pending">Il nuovo valore non è ancora pronto: nuovo tentativo tra {state.reveal.seconds} s.</p>
        )}
        {state.step === "done" && <p className="sanctuary__outcome">{state.outcome}</p>}
        {state.step === "failed" && <p role="alert">{attuneProblem(state.error, state.mined ? "shown" : "unsent")}</p>}
      </div>
      {/* RULES.md §6, in its own words: from outside every attunement looks the same. */}
      <p className="sanctuary__note muted">
        Da fuori, una salita, una salita rifiutata per mancanza di MANA e una pausa sembrano uguali: si vede solo che il
        cristallo è passato dal Santuario.
      </p>
    </div>
  );
}

function stepLabel(state: AttuneState): string {
  switch (state.step) {
    case "encrypting":
      return "Cifratura della scelta…";
    case "checking":
      return "Verifica…";
    case "confirming":
      return "Conferma nel wallet…";
    case "mining":
      return "Attesa del blocco…";
    case "reading":
      return "Lettura del cristallo…";
    case "revealing":
      return state.reveal.step === "permit" ? "Firma il permesso nel wallet…" : "Attesa della decifratura…";
    default:
      return "";
  }
}

/** The element, level and MANA in words, for a screen reader. */
function describeValues(element: bigint | undefined, level: bigint | undefined, mana: bigint | undefined): string {
  const name = element !== undefined ? ELEMENTS[Number(element)] : undefined;
  const parts = [
    name ? ELEMENT_NAMES[name].name : undefined,
    level !== undefined ? `livello ${formatCount(level)}` : undefined,
    mana !== undefined ? `${formatCount(mana)} MANA` : undefined,
  ];
  return parts.filter(Boolean).join(", ");
}

/** What the attunement did, which only the owner learns: from the choice and the level before and after. */
function outcome(rise: boolean, before: number, after: number, params: GardenParams | undefined): string {
  if (!rise) return `Pausa: il cristallo resta al livello ${after}, senza spendere MANA.`;
  if (after > before) {
    const spent = params ? ` e ha speso ${formatCount(params.levelCost * BigInt(before) ** 2n)} MANA` : "";
    return `Salita riuscita: il cristallo è al livello ${after}${spent}.`;
  }
  if (params && before >= params.maxLevel) return "Salita rifiutata: il cristallo era già al livello massimo.";
  return `Salita rifiutata: il MANA non bastava, e il cristallo resta al livello ${after}.`;
}

function revealProblem(error: Error): string {
  if (isRejection(error)) return "Permesso rifiutato nel wallet: senza la firma i valori restano cifrati.";
  return `Decifratura non riuscita: ${fragment(describeError(error))}.`;
}

/**
 * Why an attunement failed. `unsent`: nothing reached the chain. Otherwise the choice is on chain and only its result is
 * missing: `sealed` when the card shows *Decifra di nuovo*, whose decryption will say what the attunement did; `shown`
 * when the node still showed the old values, which the card keeps until the next read brings the new ones.
 */
function attuneProblem(error: Error, where: "unsent" | "sealed" | "shown"): string {
  if (where === "sealed") {
    if (isRejection(error)) {
      return "La scelta è registrata sulla catena, ma senza la firma del permesso i nuovi valori restano cifrati. Decifra di nuovo il cristallo per leggerli.";
    }
    return `La scelta è registrata sulla catena, ma la lettura dei nuovi valori non è riuscita: ${fragment(describeError(error))}. Decifra di nuovo il cristallo per leggerli.`;
  }
  if (where === "shown") {
    return "La scelta è registrata sulla catena, ma il nodo mostra ancora i valori di prima: i nuovi compariranno alla prossima lettura del cristallo, entro un minuto.";
  }
  if (revertName(error) || isRejection(error)) return writeProblem("Santuario", error, { costs: "il gas" });
  return `Santuario: ${fragment(describeError(error))}.`;
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
