// Google sign-in (demo plan D5d, DECISIONS #199): the server starts the flow and answers Google's consent URL; the page
// goes there, and Google's answer comes back through the server, which returns to the app — signed in, or with
// `?google=<outcome>` explaining why not. The outcome is read once and removed from the address bar.
import { useTranslation } from '@mc/i18n/react';
import { GOOGLE_OUTCOMES, type GoogleOutcome } from '@mc/shared/contracts';
import { useState } from 'react';

import { authApi } from '../api/auth-api.ts';
import { useErrorText } from './use-session.ts';

let pendingOutcome: GoogleOutcome | null | undefined;

/**
 * The `?google=` outcome the app was opened with (first call only; later calls return `null`), removed from the URL.
 */
export function takeGoogleOutcome(): GoogleOutcome | null {
  if (pendingOutcome === undefined) {
    const url = new URL(window.location.href);
    const value = url.searchParams.get('google');
    pendingOutcome = GOOGLE_OUTCOMES.find((outcome) => outcome === value) ?? null;
    if (url.searchParams.has('google')) {
      url.searchParams.delete('google');
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }
  const outcome = pendingOutcome;
  pendingOutcome = null;
  return outcome;
}

/** The friendly words for an outcome (admin + errors namespaces). */
export function useGoogleOutcomeText(): (outcome: GoogleOutcome) => string {
  const { t } = useTranslation('admin');
  const { t: te } = useTranslation('errors');
  return (outcome) => {
    switch (outcome) {
      case 'cancelled':
        return t('login.googleCancelled');
      case 'unknown':
        return t('login.googleUnknown');
      case 'taken':
        return te('EMAIL_TAKEN');
      case 'invite':
        return t('invite.invalidBody');
      case 'failed':
        return t('login.googleFailed');
    }
  };
}

export interface GoogleSignIn {
  readonly busy: boolean;
  readonly error: string | null;
  /** Leaves for Google (the page navigates away on success). */
  start(): Promise<void>;
}

const leaveFor = (url: string) => {
  window.location.assign(url);
};

/** Starts a Google sign-in for a login, or for accepting the invite `inviteToken` (`go` opens the URL; tests). */
export function useGoogleSignIn(inviteToken?: string, go: (url: string) => void = leaveFor): GoogleSignIn {
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy,
    error,
    start: async () => {
      setBusy(true);
      setError(null);
      try {
        const { url } = await authApi.googleStart(inviteToken === undefined ? 'login' : 'invite', inviteToken);
        go(url);
      } catch (failure) {
        setError(errorText(failure));
        setBusy(false);
      }
    },
  };
}
