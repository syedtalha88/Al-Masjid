// The signed-in admin (`GET /auth/me`) and session-expiry handling (T1.10 "session-expired handling"): any request
// that comes back 401 drops the cached admin, so the gate shows the login screen with a friendly note.
import { useTranslation } from '@mc/i18n/react';
import type { AdminMe } from '@mc/shared/contracts';
import { NetworkError, ProblemError } from '@mc/shared/http';
import { hashKey, type QueryClient, useQuery } from '@tanstack/react-query';
import { createContext, use } from 'react';

import { OUTAGE_KEY } from '../../outage/server-failed.ts';
import { draftsBelongTo } from '../../publish/draft-store.ts';
import { authApi } from '../api/auth-api.ts';
import { METHODS_KEY } from './use-auth-methods.ts';

export const ME_KEY = ['auth', 'me'] as const;

/** True for the API's "no valid session" answer. */
export const isSignedOut = (error: unknown): boolean => error instanceof ProblemError && error.status === 401;

/** 401 answers about something else than the session: the admin is still signed in. */
const NOT_THE_SESSION: ReadonlySet<string> = new Set(['PASSKEY_FAILED', 'REGISTRATION_EXPIRED']);

/** The Super Admin's read-only mode refused a write (T8.9). */
export const isReadOnlyRefusal = (error: unknown): boolean =>
  error instanceof ProblemError && error.problem.code === 'READ_ONLY_MODE';

/** What the server refuses to somebody whose role in the masjid is another one than this phone thinks (F119). */
const NOT_THEIR_ROLE: ReadonlySet<string> = new Set(['FORBIDDEN', 'PAYMENT_OWNER_ONLY']);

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
    queryFn: async ({ signal, client }) => {
      const me = await authApi.me(signal);
      // Somebody else now, e.g. logged in on another tab (one cookie for all tabs).
      const before = client.getQueryData<AdminMe>(ME_KEY);
      if (before !== undefined && before.admin.id !== me.admin.id) forgetScreens(client);
      draftsBelongTo(me.admin.id);
      return me;
    },
    retry: (count, error) => !isSignedOut(error) && count < 2,
    staleTime: 5 * 60_000,
    refetchInterval: (query) => (query.state.data?.readOnly && !isSignedOut(query.state.error) ? 60_000 : false),
    refetchOnWindowFocus: (query) => !isSignedOut(query.state.error),
    refetchOnReconnect: (query) => !isSignedOut(query.state.error),
  });
}

/** Drops everything that was loaded for the signed-in admin, except who that is ({@link ME_KEY}). */
function forgetScreens(client: QueryClient): void {
  // The sign-in ways and the outage are the server's, not the admin's.
  const keep = [ME_KEY, METHODS_KEY, OUTAGE_KEY].map((key) => hashKey(key));
  client.removeQueries({ predicate: (query) => !keep.includes(query.queryHash) });
}

/**
 * The session is over (logged out here, or a request said so): nothing that was loaded for this admin stays, because the
 * next one may log in on the same open page (review of round D, M1). Then asks who is signed in now.
 */
export async function endSession(client: QueryClient): Promise<void> {
  const asked = client.resetQueries({ queryKey: ME_KEY, exact: true });
  forgetScreens(client);
  await asked;
}

let sessionEnded = false;

/**
 * Called by the query client for every failed query/mutation: a 401 anywhere means the session ended (expired,
 * revoked on another device, logged out everywhere) — all cached data is dropped and the login screen says so. A 503
 * `READ_ONLY_MODE` (T8.9) or a refusal because of the role (F119) refreshes the admin instead.
 */
export function handleSessionError(client: QueryClient, error: unknown): void {
  // A write refused by read-only mode (T8.9): the admin is told by the screen's error toast; `/auth/me` is asked again
  // so the read-only banner shows on Home at once.
  // Their role may have been changed: the screens follow the new one at once, not only after five minutes.
  if (isReadOnlyRefusal(error) || (error instanceof ProblemError && NOT_THEIR_ROLE.has(error.problem.code))) {
    void client.invalidateQueries({ queryKey: ME_KEY });
    return;
  }
  if (!isSignedOut(error) || (error instanceof ProblemError && NOT_THE_SESSION.has(error.problem.code))) return;
  const me = client.getQueryCache().find<AdminMe>({ queryKey: ME_KEY, exact: true });
  if (me?.state.data === undefined) return; // nobody was signed in
  sessionEnded = true;
  if (isSignedOut(me.state.error)) {
    // `/auth/me` itself gave this answer: there is nothing left to ask, asking again would never end.
    me.setState({ data: undefined, dataUpdatedAt: 0 });
    forgetScreens(client);
  } else {
    void endSession(client);
  }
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
