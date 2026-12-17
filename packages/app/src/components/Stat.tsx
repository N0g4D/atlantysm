import { Fragment, type ReactNode } from "react";
import { appChain } from "../chain";
import { formatCount, formatMoment, formatRemaining, isoOf } from "../format";
import type { GardenParams } from "../garden/reads";
import { countsUntil, seasonAt, seasonEnd } from "../garden/seasons";

/**
 * One of a page's figures (`.stat`, in a `.stats` list; DESIGN.md §4): a small label, the value large, a note under it.
 * The Monolith's on the home view, and the Classifica's.
 */
export function Stat({ label, note, children }: { label: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="stat">
      <dt className="eyebrow">{label}</dt>
      <dd className="stat__value">{children}</dd>
      {note !== undefined && <dd className="stat__note">{note}</dd>}
    </div>
  );
}

/**
 * A figure with its units, such as "0,02 ETH" or "2 g 4 h": the numbers at the value's size, each unit small beside its
 * number, so that a countdown fits a figure's card. The text stays whole, with its spaces.
 */
export function Figure({ text, hidden = false }: { text: string; hidden?: boolean }) {
  return (
    <span className="stat__figure" aria-hidden={hidden || undefined}>
      {text.split(" ").map((token, index) =>
        /^\p{L}+$/u.test(token) ? (
          // The space goes inside the unit, at the unit's size: at the number's it would push the unit away.
          <span key={index} className="stat__unit">
            {" "}
            {token}
          </span>
        ) : (
          <Fragment key={index}>
            {index > 0 ? " " : ""}
            {token}
          </Fragment>
        ),
      )}
    </span>
  );
}

/**
 * How long is left until `to`, a moment of the chain, counted by the chain's own time: `now` is its latest block's,
 * which the page reads every 20 seconds (`useChainTime`). Garden judges every deadline by it, not by the player's clock
 * (SEASON0.md §4). So the count is as old as that read, up to a block and 20 seconds, and it is rounded down to the
 * minute so that the rounding at least never adds to that. The figure is for the eye, and a screen reader gets the
 * words.
 */
export function Countdown({ to, now }: { to: bigint; now: bigint }) {
  const { words, figure } = formatRemaining(to - now);
  return (
    <>
      <Figure text={figure} hidden />
      <span className="visually-hidden">tra {words}</span>
    </>
  );
}

/** A moment of the chain, to the minute in the player's time zone, with the exact second for whoever reads the page's code. */
export function Moment({ at, round }: { at: bigint; round: "down" | "up" }) {
  return <time dateTime={isoOf(at)}>{formatMoment(at, round)}</time>;
}

/**
 * The season in progress, as figures for a `.stats` list: its number, the countdown to its end and, with `deadline`,
 * the countdown to the deadline for its results, `SEASON_CLOSE_DELAY` later (RULES.md §8). The season is the one
 * Garden's calendar gives for the chain's time, so it turns with the chain, and needs no read of its own.
 *
 * `stalled` says that a read these figures wait on has failed: the page says so once, with a way to read again, and the
 * figures stop saying that they wait.
 */
export function SeasonClock({
  params,
  now,
  stalled,
  deadline = false,
}: {
  params: GardenParams | undefined;
  now: bigint | undefined;
  stalled: boolean;
  deadline?: boolean;
}) {
  const known = params !== undefined && now !== undefined ? { params, now, season: seasonAt(params, now) } : undefined;
  const waiting = <Waiting stalled={stalled} />;
  return (
    <>
      {/* Season 0 is the testnet period, and its seasons last a few days each (RULES.md §11): say which is which. */}
      <Stat label="Stagione in corso" note={`di Season 0, su ${appChain.name}`}>
        {known ? formatCount(known.season) : waiting}
      </Stat>
      <Stat
        label="Fine della stagione"
        note={
          known && (
            <>
              alle <Moment at={seasonEnd(known.params, known.season)} round="down" />
            </>
          )
        }
      >
        {known ? <Countdown to={seasonEnd(known.params, known.season)} now={known.now} /> : waiting}
      </Stat>
      {deadline && (
        <Stat
          label="Termine per pubblicare"
          note={
            known && (
              <>
                prima delle <Moment at={countsUntil(known.params, known.season)} round="down" />
              </>
            )
          }
        >
          {known ? <Countdown to={countsUntil(known.params, known.season)} now={known.now} /> : waiting}
        </Stat>
      )}
    </>
  );
}

/** In a value's place while it is read, or once its read has failed: words, never an empty value. */
export function Waiting({ stalled }: { stalled: boolean }) {
  return stalled ? (
    <span className="muted">non disponibile</span>
  ) : (
    <span className="pending">Lettura del Garden…</span>
  );
}
