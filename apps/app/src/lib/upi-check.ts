// May this phone show a UPI ID now? (F82, DECISIONS #233.) The app keeps masjid content for weeks so it opens offline —
// but a UPI ID that was switched off or changed meanwhile must not be paid to. So a UPI ID, its QR and the pay buttons
// are shown only while the server has confirmed, a short time ago, that the version on screen is the current one. Paying
// by UPI needs the internet anyway. In doubt: no UPI ID.
import { useEffect, useState } from 'react';

import { useLooksOffline } from './reachability.ts';
import { useMasjidVersions } from './versions.ts';

/** How long one confirmation counts. The versions are polled every 60 s while the app is open, so this outlasts a few misses. */
export const UPI_CONFIRMED_MS = 5 * 60_000;
/** How long "being checked" may take before the screen says that the internet is needed. */
export const UPI_CHECK_WAIT_MS = 8_000;

/**
 * `ready`: show the UPI ID. `checking`: the answer is on its way (buttons wait). `unconfirmed`: offline, or no answer —
 * show no UPI ID, say that the internet is needed.
 */
export type UpiCheck = 'ready' | 'checking' | 'unconfirmed';

/**
 * The rule, without React.
 *
 * @param input.shownVersion - the content version of the details on screen; `undefined` when there are none.
 * @param input.currentVersion - the masjid's version as the server last said; `undefined` when it never did.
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
  const age = input.now - input.confirmedAt;
  const recent = age < UPI_CONFIRMED_MS && age > -UPI_CONFIRMED_MS; // a phone clock set back counts as unknown
  const current =
    input.shownVersion !== undefined &&
    input.currentVersion !== undefined &&
    input.shownVersion >= input.currentVersion;
  return recent && current ? 'ready' : 'checking';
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
  const { versions, checkedAt } = useMasjidVersions([masjidId]);
  const offline = useLooksOffline();
  const check = upiCheck({
    offline,
    shownVersion,
    currentVersion: versions?.[masjidId]?.v,
    confirmedAt: checkedAt,
    now: usePhoneClock(),
  });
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
