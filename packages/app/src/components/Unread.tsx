import { describeError, fragment } from "../format";

/** A read that failed: what it was, in the words of "Lettura non riuscita: …", and the way to make it again. */
export interface Problem {
  what: string;
  error: Error | null;
  retry: () => unknown;
}

/**
 * What a page could not read, said once, in one alert with *Riprova*, rather than by every card that waits on it
 * (DESIGN.md §5). Nothing when every read went well.
 */
export function Unread({ problems, className }: { problems: readonly Problem[]; className?: string }) {
  const first = problems[0];
  if (!first) return null;
  return (
    <div className={className ? `actions ${className}` : "actions"}>
      <p role="alert">
        Lettura non riuscita: {problems.map((problem) => problem.what).join(", ")} (
        {fragment(describeError(first.error ?? new Error("errore sconosciuto")))}).
      </p>
      <button type="button" className="secondary" onClick={() => problems.forEach((problem) => void problem.retry())}>
        Riprova
      </button>
    </div>
  );
}
