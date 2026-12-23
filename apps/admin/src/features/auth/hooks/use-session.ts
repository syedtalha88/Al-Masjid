// The signed-in admin (`GET /auth/me`) and session-expiry handling (T1.10 "session-expired handling"): any request
// that comes back 401 drops the cached admin, so the gate shows the login screen with a friendly note.
import { useTranslation } from '@mc/i18n/react';
import type { AdminMe } from '@mc/shared/contracts';
import { NetworkError, ProblemError } from '@mc/shared/http';
import { type QueryClient, useQuery } from '@tanstack/react-query';
import { createContext, use } from 'react';

import { authApi } from '../api/auth-api.ts';

export const ME_KEY = ['auth', 'me'] as const;

/** True for the API's "no valid session" answer. */
export const isSignedOut = (error: unknown): boolean => error instanceof ProblemError && error.status === 401;

/** The Super Admin's read-only mode refused a write (T8.9). */
export const isReadOnlyRefusal = (error: unknown): boolean =>
  error instanceof ProblemError && error.problem.code === 'READ_ONLY_MODE';

/**
 * `GET /auth/me`; a 401 is an answer (signed out), not something to retry. While admin read-only mode is on (T8.9) it
 * is asked again every minute, so the banner goes away soon after the Super Admin turns the mode off.
 *
 * A signed-in admin's session is checked again when the app comes back to the front. After "signed out" nothing is asked
 * by itself any more: only a login changes that answer, and a new question would take the login screen away from an
 * admin who comes back from the mail app with the code (review of T9.3, DECISIONS #236).
 */
export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: ({ signal }) => authApi.me(signal),
    retry: (count, error) => !isSignedOut(error) && count < 2,
    staleTime: 5 * 60_000,
    refetchInterval: (query) => (query.state.data?.readOnly && !isSignedOut(query.state.error) ? 60_000 : false),
    refetchOnWindowFocus: (query) => !isSignedOut(query.state.error),
    refetchOnReconnect: (query) => !isSignedOut(query.state.error),
  });
}

let sessionEnded = false;

/**
 * Called by the query client for every failed query/mutation: a 401 anywhere means the session ended (expired,
 * revoked on another device, logged out everywhere) — the cached admin is dropped and the login screen says so. A 503
 * `READ_ONLY_MODE` refreshes the admin instead (T8.9).
 */
export function handleSessionError(client: QueryClient, error: unknown): void {
  // A write refused by read-only mode (T8.9): the admin is told by the screen's error toast; `/auth/me` is asked again
  // so the read-only banner shows on Home at once.
  if (isReadOnlyRefusal(error)) {
    void client.invalidateQueries({ queryKey: ME_KEY });
    return;
  }
  if (!isSignedOut(error)) return;
  const me = client.getQueryState(ME_KEY);
  if (me?.data === undefined) return; // nobody was signed in
  sessionEnded = true;
  // When `/auth/me` itself gave this answer there is nothing left to ask: asking again would never end.
  if (!isSignedOut(me.error)) void client.invalidateQueries({ queryKey: ME_KEY });
}

/** Reads (and clears) the "your session ended" flag for the login screen. */
export function takeSessionEnded(): boolean {
  const value = sessionEnded;
  sessionEnded = false;
  return value;
}

/** The signed-in admin, provided by the session gate to every screen. */
export const MeContext = createContext<AdminMe | null>(null);

/** The signed-in admin. Only valid below the session gate. */
export function useSignedInAdmin(): AdminMe {
  const me = use(MeContext);
  if (!me) throw new Error('useSignedInAdmin() must be used below <SessionGate>');
  return me;
}

/**
 * A friendly message for any API failure (09 §2: `errors.<CODE>`): offline → NETWORK, unknown or internal → the
 * generic message. Never the raw error text.
 */
export function useErrorText(): (error: unknown) => string {
  const { t } = useTranslation('errors');
  return (error) => {
    const code =
      error instanceof ProblemError ? error.problem.code : error instanceof NetworkError ? 'NETWORK' : 'INTERNAL_ERROR';
    // A server code this build doesn't know (newer server) falls back to the generic message.
    return t(code as 'INTERNAL_ERROR', { defaultValue: t('INTERNAL_ERROR') }); // code-shaped key, checked by i18n
  };
}
