import { useMemo, useRef, type ReactNode } from "react";
import type { Address } from "viem";
import { useAccount } from "wagmi";
import { appChain } from "../chain";
import { CrystalChip } from "../components/CrystalChip";
import { Notices, useNotices } from "../components/Notices";
import { standing } from "../components/Podium";
import { SeasonCard, type SeasonState } from "../components/SeasonCard";
import { SeasonClock } from "../components/Stat";
import { Unread, type Problem } from "../components/Unread";
import { connectProblem, useConnectWallet } from "../components/Wallet";
import { gardenAddress, gardenProblem } from "../env";
import { counted, describeError, formatCount, formatDuration, fragment } from "../format";
import {
  useChainTime,
  useCrystals,
  useGardenParams,
  useMyCrystals,
  useSeasonScores,
  useSeasons,
  type CrystalState,
  type SeasonRanking,
} from "../garden/reads";
import { seasonAt, seasonPhase } from "../garden/seasons";
import { Link, PATHS } from "../router";
import "./Ranking.css";

/**
 * Classifica (T15, RULES.md §8): the season in progress with its countdowns, its top three and the score of the
 * player's own crystals; the seasons that have ended and that nobody has closed yet, with the way to close them; and
 * the seasons already closed.
 *
 * Everything here is public: rankings, scores and deadlines, so a visitor without a wallet sees them. As in the Arena,
 * nothing on this page decrypts a secret or asks for a permit: a crystal shows its element only if the account has
 * decrypted it in this session, on the page of its crystals. A close pays its shares in secret, and each winner reads
 * its own there.
 */
export function Ranking() {
  const { address, chainId, status } = useAccount();
  const ready = status === "connected" && address !== undefined && chainId === appChain.id;

  return (
    <>
      <section className="page page-intro" aria-labelledby="classifica">
        <p className="eyebrow">Classifica</p>
        <h1 id="classifica" tabIndex={-1}>
          Le stagioni
        </h1>
        <p className="lead">
          In ogni stagione i cristalli sono classificati per le vittorie nell'Arena; a parità sta davanti chi ha
          raggiunto il punteggio per primo. Quando la stagione viene chiusa, il suo centro, dove tornano il MANA speso
          nel Santuario e quello dei cristalli frantumati, va ai primi tre in quote cifrate. Il totale non viene mai
          pubblicato.
        </p>
      </section>

      {gardenAddress === undefined ? (
        <div className="page">
          <p role="alert">{gardenProblem}</p>
        </div>
      ) : (
        // Keyed by the account and the chain: when either changes, React drops every card and what it holds (a close
        // under way) before anything renders for the next one.
        <RankingBody
          key={ready ? `${chainId}:${address}` : "visitor"}
          player={ready ? address : undefined}
          connected={status === "connected"}
        />
      )}
    </>
  );
}

function RankingBody({ player, connected }: { player: Address | undefined; connected: boolean }) {
  const params = useGardenParams();
  const time = useChainTime();
  // The season in progress is the one Garden's calendar gives for the chain's time, so the page turns to the next
  // season, and calls a past one closable, when the chain does.
  const now = time.data;
  const current = params.data && now !== undefined ? seasonAt(params.data, now) : undefined;
  const seasons = useSeasons(current);
  const owned = useMyCrystals(player);
  const reads = useCrystals(owned.data ?? []);
  const scores = useSeasonScores(current, owned.data);
  const notices = useNotices();
  const pastHeading = useRef<HTMLHeadingElement>(null);

  // Whose a ranked crystal is comes from the list of the player's crystals; its element from the crystal itself, once
  // read, and only if the player has decrypted it.
  const ownedIds = useMemo(() => new Set(owned.data ?? []), [owned.data]);
  const mine = useMemo(
    () =>
      new Map(
        reads.flatMap((read) =>
          read.data && player && read.data.owner.toLowerCase() === player.toLowerCase()
            ? [[read.data.tokenId, read.data] as const]
            : [],
        ),
      ),
    [reads, player],
  );

  // The rankings read so far. When a new season begins they stay on the page while the list is read again, and the new
  // season, not in it yet, says that it is being read.
  const rankings = current !== undefined ? seasons.data : undefined;
  const running = rankings?.find((ranking) => ranking.season === current);
  // The latest first: the season that has just ended is the one whose results may still count.
  const ended =
    current !== undefined
      ? rankings?.filter((ranking) => ranking.season < current && !ranking.closed).reverse()
      : undefined;
  const past = rankings?.filter((ranking) => ranking.closed).reverse();

  // What could not be read, said once at the top with one way to read it again. Without Garden's parameters or the
  // chain's time there is no season to speak of; a time or a ranking read before stays on the page, and the alert says
  // that it could not be read again, so that a countdown standing still is not taken for the chain's.
  const problems: Problem[] = [];
  if (params.isError) problems.push({ what: "i parametri del Garden", error: params.error, retry: params.refetch });
  if (time.isError) problems.push({ what: "l'ora della catena", error: time.error, retry: time.refetch });
  if (seasons.isError) problems.push({ what: "le classifiche", error: seasons.error, retry: seasons.refetch });
  const stalled = params.isError || time.isError || seasons.isError;

  const delay = params.data?.seasonCloseDelay;
  const shares = params.data?.prizeShares;

  const card = (ranking: SeasonRanking, state: SeasonState) =>
    params.data && now !== undefined ? (
      <SeasonCard
        ranking={ranking}
        state={state}
        params={params.data}
        now={now}
        player={player}
        connected={connected}
        owned={ownedIds}
        mine={mine}
        onClosed={(season, paid) => {
          notices.add(
            `closed-${season}`,
            paid === undefined
              ? `La stagione n. ${formatCount(season)} era già stata chiusa.`
              : paid.length === 0
                ? `Stagione n. ${formatCount(season)} chiusa: non aveva cristalli in classifica, e ciò che restava nel suo centro è passato a quello della stagione in corso.`
                : `Stagione n. ${formatCount(season)} chiusa: ogni cristallo della sua classifica che esiste ancora ha preso la quota del suo posto, cifrata, e il resto del centro è passato a quello della stagione in corso. Chi ne possiede uno vede la quota nel MANA del suo cristallo.`,
          );
          // The card has left the seasons to close with the button the player pressed, whoever closed the season: the
          // focus goes to the title of the list it is in now.
          pastHeading.current?.focus();
          pastHeading.current?.scrollIntoView({ block: "nearest" });
        }}
      />
    ) : null;

  return (
    <>
      {/* What the page has done and what it could not read, above everything else and outside the sections' rhythm. */}
      <div className="page ranking-top">
        <Notices notices={notices.list} onDismiss={notices.dismiss} />
        <Unread problems={problems} className="ranking-top__problem" />
      </div>

      <div className="page ranking-layout">
        <section className="ranking-section" aria-labelledby="in-corso">
          {/* The figures below say it to the eye: the season in progress, first among them. */}
          <h2 id="in-corso" className="visually-hidden">
            Stagione in corso
          </h2>
          <dl className="stats ranking-clock">
            <SeasonClock params={params.data} now={now} stalled={params.isError || time.isError} deadline />
          </dl>
          <p className="ranking-section__about muted">
            Un duello conta per la stagione in cui si è combattuto se il suo risultato è pubblicato{" "}
            {delay === undefined
              ? "entro un termine che segue di poco la fine della stagione"
              : delay === 0n
                ? "prima che la stagione finisca"
                : `meno di ${formatDuration(delay)} dopo la fine della stagione`}
            ; più tardi conta solo nei record dei cristalli. Da allora la classifica è definitiva, e chiunque può
            chiudere la stagione.
          </p>
          <div className="ranking-now">
            {running ? card(running, "running") : !stalled && <p className="pending">Lettura della classifica…</p>}
            <MyScores
              player={player}
              connected={connected}
              owned={owned}
              scores={scores}
              waiting={current === undefined && !stalled}
              top={running?.top}
              mine={mine}
            />
          </div>
        </section>

        <section className="ranking-section" aria-labelledby="da-chiudere">
          <header className="ranking-section__header">
            <h2 id="da-chiudere">Stagioni da chiudere</h2>
            {ended && <p className="muted">{counted(ended.length, "stagione", "stagioni")}</p>}
          </header>
          {/* The shares stand without articles: Italian would want "l'8%" or "lo 0%", and another deployment may have them. */}
          <p className="ranking-section__about muted">
            Le stagioni finite che nessuno ha ancora chiuso, dalla più recente. Una stagione si può chiudere dal termine
            per pubblicare i suoi risultati: da allora può farlo chiunque, e chi la chiude paga il gas. Chiunque sia,
            gli stessi cristalli prendono le stesse quote del centro
            {shares ? ` (${shares[0]}%, ${shares[1]}% e ${shares[2]}%, arrotondate per difetto)` : ""}. La quota di un
            posto vuoto, o di un cristallo frantumato prima della chiusura, resta nel centro della stagione in corso.
            Ogni vincitore vede la sua quota nel MANA del suo cristallo, nella pagina{" "}
            <Link to={PATHS.crystals}>I tuoi cristalli</Link>.
          </p>
          <SeasonList
            seasons={ended}
            stalled={stalled}
            empty="Nessuna stagione aspetta di essere chiusa."
            card={(ranking) =>
              card(
                ranking,
                params.data && now !== undefined ? seasonPhase(params.data, ranking.season, now) : "counting",
              )
            }
          />
        </section>

        <section className="ranking-section" aria-labelledby="passate">
          <header className="ranking-section__header">
            <h2 id="passate" ref={pastHeading} tabIndex={-1}>
              Stagioni passate
            </h2>
            {past && <p className="muted">{counted(past.length, "stagione", "stagioni")}</p>}
          </header>
          <p className="ranking-section__about muted">
            Le stagioni già chiuse, dalla più recente, con i loro primi tre.
          </p>
          <SeasonList
            seasons={past}
            stalled={stalled}
            empty="Nessuna stagione è ancora stata chiusa."
            card={(ranking) => card(ranking, "closed")}
          />
        </section>
      </div>
    </>
  );
}

/** Some seasons, each on its card: waiting to be read, none, or the cards. What could not be read is said at the top. */
function SeasonList({
  seasons,
  stalled,
  empty,
  card,
}: {
  seasons: readonly SeasonRanking[] | undefined;
  stalled: boolean;
  empty: string;
  card: (ranking: SeasonRanking) => ReactNode;
}) {
  if (seasons === undefined) {
    return stalled ? null : <p className="pending">Lettura delle stagioni…</p>;
  }
  if (seasons.length === 0) return <p className="card empty-card">{empty}</p>;
  return (
    <ul className="season-list" role="list">
      {seasons.map((ranking) => (
        <li key={ranking.season.toString()}>{card(ranking)}</li>
      ))}
    </ul>
  );
}

/**
 * The player's crystals in the season in progress: the wins and losses that count for it (`scoreOf`), and the place of
 * those among its top three. Public, like every record; the page only gathers the player's own.
 */
function MyScores({
  player,
  connected,
  owned,
  scores,
  waiting,
  top,
  mine,
}: {
  player: Address | undefined;
  connected: boolean;
  owned: ReturnType<typeof useMyCrystals>;
  scores: ReturnType<typeof useSeasonScores>;
  /** The season in progress is not known yet: the scores cannot be asked for. */
  waiting: boolean;
  top: SeasonRanking["top"] | undefined;
  mine: ReadonlyMap<bigint, CrystalState>;
}) {
  const { connect, connecting, error } = useConnectWallet();
  return (
    <section className="card my-scores" aria-labelledby="punteggi">
      <header className="my-scores__header">
        <p className="eyebrow">In questa stagione</p>
        <h3 id="punteggi">I tuoi cristalli</h3>
      </header>
      {!player ? (
        connected ? (
          <p>Il wallet è su un'altra rete. Passa a {appChain.name} dall'intestazione per vedere i tuoi cristalli.</p>
        ) : (
          <>
            <p>Collega il wallet per vedere il punteggio dei tuoi cristalli nella stagione in corso.</p>
            <div className="actions">
              <button type="button" onClick={connect} disabled={connecting}>
                {connecting ? "Collegamento…" : "Collega il wallet"}
              </button>
              {error && <p role="alert">{connectProblem(error)}</p>}
            </div>
          </>
        )
      ) : owned.isLoadingError ? (
        <Failed what="Lettura dei tuoi cristalli non riuscita" error={owned.error} retry={() => void owned.refetch()} />
      ) : owned.isPending ? (
        <p className="pending">Lettura dei tuoi cristalli…</p>
      ) : owned.data.length === 0 ? (
        <p>
          Non hai ancora cristalli: forgiane uno nella pagina <Link to={PATHS.crystals}>I tuoi cristalli</Link>.
        </p>
      ) : scores.isLoadingError ? (
        <Failed what="Lettura dei punteggi non riuscita" error={scores.error} retry={() => void scores.refetch()} />
      ) : scores.isPending ? (
        waiting || scores.fetchStatus !== "idle" ? (
          <p className="pending">Lettura dei punteggi…</p>
        ) : null
      ) : (
        <>
          <p className="my-scores__about muted">
            Le vittorie e le sconfitte che contano per la stagione in corso: quelle dei suoi duelli il cui risultato è
            già stato pubblicato. I risultati si pubblicano dall'<Link to={PATHS.arena}>Arena</Link>.
          </p>
          {scores.isError && (
            <Failed
              what="I punteggi non si sono potuti leggere di nuovo"
              error={scores.error}
              retry={() => void scores.refetch()}
            />
          )}
          <ul className="my-scores__list" role="list">
            {scores.data.map((score) => {
              const place = top && standing(top, score.tokenId);
              return (
                <li key={score.tokenId.toString()}>
                  <CrystalChip
                    tokenId={score.tokenId}
                    element={mine.get(score.tokenId)?.handles.element}
                    note={`${counted(score.wins, "vittoria", "vittorie")}, ${counted(score.losses, "sconfitta", "sconfitte")}${place ? ` · ${place}` : ""}`}
                  />
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

/** A read that failed, with the way to make it again. */
function Failed({ what, error, retry }: { what: string; error: Error | null; retry: () => void }) {
  return (
    <div className="actions">
      <p role="alert">
        {what}: {fragment(describeError(error ?? new Error("errore sconosciuto")))}.
      </p>
      <button type="button" className="secondary" onClick={retry}>
        Riprova
      </button>
    </div>
  );
}
