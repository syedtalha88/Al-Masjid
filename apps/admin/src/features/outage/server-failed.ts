// Where a request says that the server failed, and the only part of the outage notice (F88) that loads with the app.
import { NetworkError, ProblemError, ResponseError } from '@mc/shared/http';

/** Query key of "is the database down?" — about the server, not about who is signed in. */
export const OUTAGE_KEY = ['outage'] as const;

const listeners = new Set<() => void>();

/** Calls `listener` each time a request fails on the server's side. Returns the function that ends it. */
export function onServerFailure(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Tells the listeners about a failed request, if the database may be the reason: a 5xx answer, or none in time. Not the
 * Super Admin's read-only mode (a 503 that is meant), a refusal, or a phone without network.
 */
export function noteFailure(error: unknown): void {
  const server =
    error instanceof ProblemError
      ? error.status >= 500 && error.problem.code !== 'READ_ONLY_MODE'
      : error instanceof ResponseError
        ? error.status >= 500
        : error instanceof NetworkError && error.reason === 'timeout';
  if (server) for (const listener of listeners) listener();
}
