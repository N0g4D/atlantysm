import { gardenAddress, gardenProblem } from "../env";
import { counted, formatCount, formatEth } from "../format";
import { useChainTime, useGardenParams, useWorld } from "../garden/reads";
import { Figure, SeasonClock, Stat, Waiting } from "./Stat";
import { Unread, type Problem } from "./Unread";

/**
 * The state of the world, as the Monolith's figures (SEASON0.md §4): the crystals alive, the charges the Monolith
 * holds for them, the season in progress and the countdown to its end. All of it is public and read through the app's
 * own endpoint, so a visitor without a wallet sees it.
 *
 * The charges are Garden's `CHARGE` times its live crystals, which is what it holds for them (SEASON0.md §2.1). ETH
 * that reached Garden without a call would sit on top of that in its balance, and belongs to no crystal.
 */
export function World() {
  const params = useGardenParams();
  const time = useChainTime();
  const world = useWorld();

  if (gardenAddress === undefined) return <p role="alert">{gardenProblem}</p>;

  // What could not be read, said once under the figures. A count or a time read before stays on the page, and the
  // alert says that it could not be read again.
  const problems: Problem[] = [];
  if (params.isError) problems.push({ what: "i parametri del Garden", error: params.error, retry: params.refetch });
  if (world.isError) problems.push({ what: "i cristalli vivi", error: world.error, retry: world.refetch });
  if (time.isError) problems.push({ what: "l'ora della catena", error: time.error, retry: time.refetch });

  return (
    <>
      <dl className="stats">
        <Stat
          label="Cristalli vivi"
          note={
            world.data &&
            (world.data.forged === 0n
              ? "nessuno forgiato finora"
              : `su ${counted(world.data.forged, "forgiato", "forgiati")}`)
          }
        >
          {world.data ? formatCount(world.data.live) : <Waiting stalled={world.isError} />}
        </Stat>
        <Stat label="Cariche custodite" note={params.data && `${formatEth(params.data.charge)} per cristallo`}>
          {world.data && params.data ? (
            <Figure text={formatEth(world.data.live * params.data.charge)} />
          ) : (
            <Waiting stalled={world.isError || params.isError} />
          )}
        </Stat>
        <SeasonClock params={params.data} now={time.data} stalled={params.isError || time.isError} />
      </dl>
      <Unread problems={problems} />
    </>
  );
}
