import { useMemo, useRef, type ReactNode, type RefObject } from "react";
import type { Address } from "viem";
import { useAccount } from "wagmi";
import { appChain } from "../chain";
import { DuelCard, type ResultRead } from "../components/DuelCard";
import { LobbyCard } from "../components/LobbyCard";
import { Notices, useNotices } from "../components/Notices";
import { OpenLobby } from "../components/OpenLobby";
import { connectProblem, useConnectWallet } from "../components/Wallet";
import { gardenAddress, gardenProblem } from "../env";
import { counted, describeError, formatCount, formatDuration, fragment, revertName } from "../format";
import {
  useChainTime,
  useCrystals,
  useDuelResults,
  useDuels,
  useGardenParams,
  useMyCrystals,
  useOpenLobbies,
  type CrystalState,
  type DuelState,
} from "../garden/reads";
import { Link, PATHS } from "../router";
import "./Arena.css";

/**
 * L'Arena (T14, RULES.md §7): the open lobbies, opening one, cancelling it after its timeout, joining another player's,
 * the player's duels, and publishing the results that wait for it. The results of other players' duels are not listed:
 * that feed waits until after the submission (TASKS.md, M2).
 *
 * Lobbies and duels are public, so a visitor without a wallet sees them, and every duel waiting for its result. A
 * player's own crystals show their element only once decrypted on the page of the player's crystals: nothing here
 * decrypts a secret or asks for a permit. The only decryption is a duel's outcome, which Garden made public.
 */
export function Arena() {
  const { address, chainId, status } = useAccount();
  const ready = status === "connected" && address !== undefined && chainId === appChain.id;

  return (
    <>
      <section className="page page-intro" aria-labelledby="arena">
        <p className="eyebrow">L'Arena</p>
        <h1 id="arena" tabIndex={-1}>
          Sfide e duelli
        </h1>
        <p className="lead">
          Porta un cristallo in duello: il suo elemento è la tua mossa. L'Acqua batte il Fuoco, il Fuoco batte la Terra,
          la Terra batte l'Acqua; tra due cristalli dello stesso elemento vince il livello più alto, e a parità decide
          una moneta cifrata. Un duello pubblica chi ha vinto e chi ha perso, e nient'altro.
        </p>
      </section>

      {gardenAddress === undefined ? (
        <div className="page">
          <p role="alert">{gardenProblem}</p>
        </div>
      ) : (
        // Keyed by the account and the chain: when either changes, React drops every card and what it holds (a choice,
        // a publication under way) before anything renders for the next one.
        <ArenaBody
          key={ready ? `${chainId}:${address}` : "visitor"}
          player={ready ? address : undefined}
          connected={status === "connected"}
        />
      )}
    </>
  );
}

function ArenaBody({ player, connected }: { player: Address | undefined; connected: boolean }) {
  const params = useGardenParams();
  const time = useChainTime();
  const lobbies = useOpenLobbies();
  const duels = useDuels();
  const owned = useMyCrystals(player);
  const reads = useCrystals(owned.data ?? []);
  const notices = useNotices();
  const lobbiesHeading = useRef<HTMLHeadingElement>(null);
  const duelsHeading = useRef<HTMLHeadingElement>(null);
  const othersHeading = useRef<HTMLHeadingElement>(null);

  // The player's crystals as read now, once every one of them has answered. A crystal sold or shattered since the list
  // was read is left out; one whose read failed for another reason leaves the whole list unknown, and says so (below),
  // rather than telling the player it has fewer crystals than it has.
  const failedReads = reads.filter(
    (read) => read.isError && read.data === undefined && revertName(read.error) !== "ERC721NonexistentToken",
  );
  const crystals = useMemo<CrystalState[] | undefined>(() => {
    if (!player || !owned.data || reads.some((read) => read.isPending)) return undefined;
    if (reads.some((read) => read.isError && !read.data && revertName(read.error) !== "ERC721NonexistentToken")) {
      return undefined;
    }
    return reads.flatMap((read) =>
      read.data && read.data.owner.toLowerCase() === player.toLowerCase() ? [read.data] : [],
    );
  }, [player, owned.data, reads]);
  const mine = useMemo(
    () => new Map((crystals ?? []).map((crystal) => [crystal.tokenId, crystal] as const)),
    [crystals],
  );
  const free = crystals?.filter((crystal) => crystal.openLobby === 0n);

  // The player's duels are those of the crystals it holds, newest first; the rest wait only for their result. Until the
  // player's crystals are read, neither list is drawn, so that none of its duels shows for a moment among the others.
  const ids = useMemo(() => new Set(owned.data ?? []), [owned.data]);
  const ours = (duel: DuelState) => ids.has(duel.creatorCrystal) || ids.has(duel.challengerCrystal);
  const split = player === undefined || owned.data !== undefined;
  const myDuels = player && split ? duels.data?.filter(ours).reverse() : undefined;
  const othersPending = split ? duels.data?.filter((duel) => !duel.published && !(player && ours(duel))) : undefined;
  const published = myDuels?.filter((duel) => duel.published) ?? [];
  const results = useDuelResults(published, params.data);
  const resultOf = (duel: DuelState): ResultRead | undefined =>
    duel.published
      ? {
          result: results.data?.found.get(duel.id),
          error: results.isError ? results.error : undefined,
          retry: () => void results.refetch(),
        }
      : undefined;

  const now = time.data;
  const delay = params.data ? formatDuration(params.data.seasonCloseDelay) : undefined;

  // What could not be read, said once at the top with one way to read it again: without Garden's parameters there are
  // no stake bounds, deadlines or cancel times; without the chain's time no deadline can be called past.
  const unread: { what: string; error: Error | null; retry: () => Promise<unknown> }[] = [
    params.isError ? { what: "i parametri del Garden", error: params.error, retry: params.refetch } : undefined,
    time.isError && time.data === undefined
      ? { what: "l'ora della catena", error: time.error, retry: time.refetch }
      : undefined,
    failedReads.length > 0
      ? {
          what: failedReads.length === 1 ? "uno dei tuoi cristalli" : "alcuni dei tuoi cristalli",
          error: failedReads[0]!.error,
          retry: () => Promise.all(failedReads.map((read) => read.refetch())),
        }
      : undefined,
  ].filter((problem): problem is NonNullable<typeof problem> => problem !== undefined);

  /** When a card goes away with the button the player pressed, the focus goes to its list's title. */
  const focus = (heading: RefObject<HTMLHeadingElement>) => {
    heading.current?.focus();
    heading.current?.scrollIntoView({ block: "nearest" });
  };

  // A duel of the player's stays in its list once published, with its result; any other leaves the list of those
  // waiting, and the focus goes to that list's title.
  const duelCard = (duel: DuelState, stays: boolean) => (
    <li key={duel.id.toString()}>
      <DuelCard
        duel={duel}
        player={player}
        connected={connected}
        mine={mine}
        params={params.data}
        now={now}
        result={resultOf(duel)}
        stays={stays}
        onSettled={(settled, result) => {
          notices.add(
            `published-${settled.id}`,
            result
              ? `Risultato del duello n. ${formatCount(settled.id)} pubblicato: ha vinto il cristallo n. ${formatCount(result.winner)}.`
              : `Il risultato del duello n. ${formatCount(settled.id)} era già stato pubblicato.`,
          );
          if (!stays) focus(othersHeading);
        }}
      />
    </li>
  );

  return (
    <div className="page arena-layout">
      <div className="arena-top">
        <Notices notices={notices.list} onDismiss={notices.dismiss} />
        {unread.length > 0 && (
          <div className="actions arena-top__problem">
            <p role="alert">
              Lettura non riuscita: {unread.map((problem) => problem.what).join(", ")} (
              {fragment(describeError(unread[0]!.error ?? new Error("errore sconosciuto")))}).
            </p>
            <button
              type="button"
              className="secondary"
              onClick={() => unread.forEach((problem) => void problem.retry())}
            >
              Riprova
            </button>
          </div>
        )}
        {player ? (
          <OpenLobby
            player={player}
            crystals={crystals}
            params={params.data}
            stalled={params.isError || failedReads.length > 0}
            onOpened={(lobbyId, tokenId, stake) =>
              notices.add(
                `opened-${tokenId}`,
                `${lobbyId !== undefined ? `Sfida n. ${formatCount(lobbyId)} aperta` : "Sfida aperta"} con il cristallo n. ${formatCount(tokenId)} e una posta di ${formatCount(stake)} MANA: aspetta uno sfidante.`,
              )
            }
          />
        ) : (
          <Connect connected={connected} />
        )}
      </div>

      <section className="arena-section" aria-labelledby="sfide">
        <header className="arena-section__header">
          <h2 id="sfide" ref={lobbiesHeading} tabIndex={-1}>
            Sfide aperte
          </h2>
          {lobbies.data && <p className="muted">{counted(lobbies.data.length, "sfida", "sfide")}</p>}
        </header>
        <p className="arena-section__about muted">
          Di una sfida si vedono il cristallo che aspetta, la posta e i risultati pubblicati dei suoi duelli. Il livello
          del cristallo lo legge solo chi lo possiede, l'elemento anche chi lo ha posseduto prima.
        </p>
        <List
          query={lobbies}
          reading="Lettura delle sfide…"
          failed="Lettura delle sfide non riuscita"
          empty="Nessuna sfida aperta in questo momento."
          className="lobby-list"
        >
          {(lobbies.data ?? []).map((lobby) => (
            <li key={lobby.id.toString()}>
              <LobbyCard
                lobby={lobby}
                player={player}
                connected={connected}
                free={free}
                params={params.data}
                now={now}
                onCancelled={(cancelled) => {
                  notices.add(
                    `cancelled-${cancelled.id}`,
                    `Sfida n. ${formatCount(cancelled.id)} annullata: il cristallo n. ${formatCount(cancelled.crystal)} è di nuovo libero, con la sua posta se l'aveva messa in palio.`,
                  );
                  focus(lobbiesHeading);
                }}
                onFought={(duel) => {
                  notices.add(
                    `fought-${duel.id}`,
                    `Duello n. ${formatCount(duel.id)} combattuto: il risultato conta quando qualcuno lo pubblica.`,
                  );
                  focus(duelsHeading);
                }}
              />
            </li>
          ))}
        </List>
      </section>

      {player && (
        <section className="arena-section" aria-labelledby="duelli">
          <header className="arena-section__header">
            <h2 id="duelli" ref={duelsHeading} tabIndex={-1}>
              I tuoi duelli
            </h2>
            {myDuels && <p className="muted">{counted(myDuels.length, "duello", "duelli")}</p>}
          </header>
          <p className="arena-section__about muted">
            I duelli dei cristalli che possiedi, dal più recente. Se la posta si è spostata lo vedi dal MANA del tuo
            cristallo, nella pagina <Link to={PATHS.crystals}>I tuoi cristalli</Link>.
          </p>
          {owned.isLoadingError ? (
            <div className="actions">
              <p role="alert">Lettura dei tuoi cristalli non riuscita: {fragment(describeError(owned.error))}.</p>
              <button type="button" className="secondary" onClick={() => void owned.refetch()}>
                Riprova
              </button>
            </div>
          ) : (
            <List
              query={split ? duels : owned}
              reading="Lettura dei tuoi duelli…"
              failed="Lettura dei duelli non riuscita"
              empty="I tuoi cristalli non hanno ancora combattuto."
              className="duel-list"
            >
              {(myDuels ?? []).map((duel) => duelCard(duel, true))}
            </List>
          )}
        </section>
      )}

      <section className="arena-section" aria-labelledby="da-pubblicare">
        <header className="arena-section__header">
          <h2 id="da-pubblicare" ref={othersHeading} tabIndex={-1}>
            {player ? "Altri duelli da pubblicare" : "Duelli da pubblicare"}
          </h2>
          {othersPending && <p className="muted">{counted(othersPending.length, "duello", "duelli")}</p>}
        </header>
        <p className="arena-section__about muted">
          Appena il duello è combattuto, chiunque può decifrarne il risultato; conta quando qualcuno lo pubblica, con la
          prova della decifratura che il Garden verifica. Chiunque può farlo, così nessuno lo blocca restando lontano;
          chi pubblica paga il gas. Il risultato conta per la classifica della stagione in cui il duello si è combattuto
          solo se arriva {delay ? `meno di ${delay} dopo la fine della stagione` : "poco dopo la fine della stagione"};
          dopo, conta solo nei record dei cristalli.
        </p>
        <List
          query={split ? duels : owned}
          reading="Lettura dei duelli…"
          failed="Lettura dei duelli non riuscita"
          empty={player ? "Nessun altro duello aspetta il suo risultato." : "Nessun duello aspetta il suo risultato."}
          className="duel-list"
        >
          {(othersPending ?? []).map((duel) => duelCard(duel, false))}
        </List>
      </section>
    </div>
  );
}

/**
 * A list read from Garden: waiting, failed with a way to read it again, empty, or its cards. A later read that fails
 * keeps the cards as they were, and says so.
 */
function List({
  query,
  reading,
  failed,
  empty,
  className,
  children,
}: {
  query: {
    isPending: boolean;
    isLoadingError: boolean;
    isError: boolean;
    error: Error | null;
    refetch: () => unknown;
  };
  reading: string;
  failed: string;
  empty: string;
  className: string;
  children: ReactNode[];
}) {
  if (query.isPending) {
    return (
      <p className="pending" aria-live="polite">
        {reading}
      </p>
    );
  }
  const retry = (
    <button type="button" className="secondary" onClick={() => void query.refetch()}>
      Riprova
    </button>
  );
  if (query.isLoadingError) {
    return (
      <div className="actions">
        <p role="alert">
          {failed}: {fragment(describeError(query.error ?? new Error("errore sconosciuto")))}.
        </p>
        {retry}
      </div>
    );
  }
  return (
    <>
      {query.isError && (
        <div className="actions">
          <p role="alert">
            Non si è potuto leggere di nuovo: {fragment(describeError(query.error ?? new Error("errore sconosciuto")))}.
          </p>
          {retry}
        </div>
      )}
      {children.length === 0 ? (
        <p className="card empty-card">{empty}</p>
      ) : (
        <ul className={className} role="list">
          {children}
        </ul>
      )}
    </>
  );
}

/** Without a wallet on the right chain the Arena can be watched, not played: say what to do. */
function Connect({ connected }: { connected: boolean }) {
  const { connect, connecting, error } = useConnectWallet();
  return (
    <div className="card connect-card">
      {connected ? (
        <p>Il wallet è su un'altra rete. L'Arena è su {appChain.name}: cambia rete dall'intestazione della pagina.</p>
      ) : (
        <>
          <p>Collega il wallet per aprire una sfida, entrare in quella di un altro e vedere i tuoi duelli.</p>
          <button type="button" onClick={connect} disabled={connecting}>
            {connecting ? "Collegamento…" : "Collega il wallet"}
          </button>
          {error && <p role="alert">{connectProblem(error)}</p>}
        </>
      )}
    </div>
  );
}
