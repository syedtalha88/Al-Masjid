// May this phone show a UPI ID now? (F82, DECISIONS #233.) The app keeps masjid content for weeks so it opens offline —
// but a UPI ID that was switched off or changed meanwhile must not be paid to. So a UPI ID, its QR and the pay buttons
// are shown only while the server has confirmed, a short time ago, that the version on screen is the current one. Paying
// by UPI needs the internet anyway. In doubt: no UPI ID.
import { useEffect, useState } from 'react';

import { useConfirmedVersion } from './confirmed-versions.ts';
import { useLooksOffline } from './reachability.ts';
import { useMasjidVersions } from './versions.ts';

/** How long one confirmation counts. The versions are polled every 60 s while the app is open, so this outlasts a few misses. */
export const UPI_CONFIRMED_MS = 5 * 60_000;
/** How long "being checked" may take before the screen says that the internet is needed. */
export const UPI_CHECK_WAIT_MS = 8_000;
/** How often the server is asked again while a UPI ID waits for its answer (the usual poll is every 60 s). */
export const UPI_ASK_AGAIN_MS = 10_000;

/**
 * `ready`: show the UPI ID. `checking`: the answer is on its way (buttons wait). `unconfirmed`: offline, or no answer —
 * show no UPI ID, say that the internet is needed.
 */
export type UpiCheck = 'ready' | 'checking' | 'unconfirmed';

/**
 * The rule, without React.
 *
 * @param input.shownVersion - the content version of the details on screen; `undefined` when there are none.
 * @param input.currentVersion - the masjid's version as the server itself last said (never an answer from the service
 *   worker's cache); `undefined` when it has not since the app was opened.
 * @param input.confirmedAt - when it said so (ms), 0 = never.
 */
export function upiCheck(input: {
  readonly offline: boolean;
  readonly shownVersion: number | undefined;
  readonly currentVersion: number | undefined;
  readonly confirmedAt: number;
  readonly now: number;
}): UpiCheck {
  if (input.offline) return 'unconfirmed';
  // Exactly this version, not "this one or newer": what was loaded during a break-in can claim any number, and the
  // repair ends it by giving the masjid a new one (scripts/raise-versions.ts).
  const current = input.shownVersion !== undefined && input.shownVersion === input.currentVersion;
  return isRecent(input.confirmedAt, input.now) && current ? 'ready' : 'checking';
}

/** Whether a confirmation still counts. A phone clock that was set back makes it unknown. */
function isRecent(confirmedAt: number, now: number): boolean {
  const age = now - confirmedAt;
  return age < UPI_CONFIRMED_MS && age > -UPI_CONFIRMED_MS;
}

/**
 * The phone's own clock, read again every 30 s and when the app comes back to the front: a confirmation runs out. Not
 * `useNow`: that one is corrected by the server's clock, and the confirmation time is not.
 */
function usePhoneClock(): number {
  const [at, setAt] = useState(() => Date.now());
  useEffect(() => {
    const read = () => {
      setAt(Date.now());
    };
    const timer = setInterval(read, 30_000);
    document.addEventListener('visibilitychange', read);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', read);
    };
  }, []);
  return at;
}

/**
 * Whether the UPI ID of `masjidId` may be shown, for details of version `shownVersion` (pass `undefined` while an older
 * version stands in for the one being loaded). Re-checked every minute and whenever the versions or the network change.
 */
export function useUpiCheck(masjidId: string, shownVersion: number | undefined): UpiCheck {
  const { ask } = useMasjidVersions([masjidId]); // polls; only what the server confirms counts here
  const confirmed = useConfirmedVersion(masjidId);
  const offline = useLooksOffline();
  const now = usePhoneClock();
  const confirmedAt = confirmed?.at ?? 0;
  const check = upiCheck({ offline, shownVersion, currentVersion: confirmed?.v, confirmedAt, now });

  // The versions kept from last time can be fresh enough for the poll to wait up to 60 s, and on a slow network the
  // worker's cached answer ends the question: ask at once, and again, for as long as the UPI ID waits for it. Also when
  // the details are newer than the last answer (the masjid published a moment ago, the CDN's answer is up to 15 s old).
  const ahead = shownVersion !== undefined && confirmed !== undefined && shownVersion > confirmed.v;
  const unanswered = offline || ahead || !isRecent(confirmedAt, now);
  useEffect(() => {
    if (!unanswered) return;
    const askNow = () => {
      if (navigator.onLine && document.visibilityState === 'visible') ask();
    };
    askNow();
    const timer = setInterval(askNow, UPI_ASK_AGAIN_MS);
    return () => {
      clearInterval(timer);
    };
  }, [unanswered, ask]);
  const [waitedTooLong, setWaitedTooLong] = useState(false);
  const checking = check === 'checking';
  useEffect(() => {
    if (!checking) return;
    const timer = setTimeout(() => {
      setWaitedTooLong(true);
    }, UPI_CHECK_WAIT_MS);
    return () => {
      clearTimeout(timer);
      setWaitedTooLong(false);
    };
  }, [checking]);
  return checking && waitedTooLong ? 'unconfirmed' : check;
}
