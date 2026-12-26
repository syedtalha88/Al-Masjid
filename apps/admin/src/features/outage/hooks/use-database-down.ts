import { type QueryClient, queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { METHODS_KEY } from '../../auth/hooks/use-auth-methods.ts';
import { isSignedOut } from '../../auth/hooks/use-session.ts';
import { databaseDown } from '../api/health.ts';
import { onServerFailure, OUTAGE_KEY } from '../server-failed.ts';

/** However many requests fail, the health address is asked at most this often. */
export const ASK_AT_MOST_EVERY_MS = 10_000;
/** While the notice shows and the app is in front. */
export const LOOK_AGAIN_EVERY_MS = 30_000;

const outage = queryOptions({
  queryKey: OUTAGE_KEY,
  queryFn: databaseDown,
  retry: false,
  staleTime: ASK_AT_MOST_EVERY_MS,
  // Without data nothing is asked by itself: only a failed request asks.
  refetchInterval: (query) => (query.state.data === true ? LOOK_AGAIN_EVERY_MS : false),
  refetchOnWindowFocus: (query) => query.state.data === true,
  refetchOnReconnect: (query) => query.state.data === true,
});

/**
 * What failed meanwhile is asked again; everything else stays. Not "signed out": that is an answer, and asking again would
 * take the login screen away from somebody who types there (DECISIONS #236).
 */
function askAgain(client: QueryClient): void {
  void client.invalidateQueries({
    predicate: ({ state }) => state.status === 'error' && !isSignedOut(state.error),
  });
  void client.invalidateQueries({ queryKey: METHODS_KEY }); // it came without the support number
}

/**
 * Whether the server says that its database is down (F88). Asked when this mounts and when a request fails; while it is
 * down, every 30 seconds, until it is back. An unanswered question changes nothing.
 */
export function useDatabaseDown(): boolean {
  const client = useQueryClient();
  const down = useQuery(outage).data === true;
  useEffect(
    () =>
      onServerFailure(() => {
        client.query(outage).catch(() => undefined); // no answer: nothing is known
      }),
    [client],
  );
  const wasDown = useRef(false);
  useEffect(() => {
    if (wasDown.current && !down) askAgain(client);
    wasDown.current = down;
  }, [client, down]);
  return down;
}
