// The token of an invite link (`/invite#<token>`, 04 R3). It opens an account, so it leaves the address bar and the
// history as soon as the app runs — before the code of the invite flow is asked for, which can take long or fail
// (review of T9.3, DECISIONS #236) — and is kept in memory only.
let held: string | null = null;

/**
 * Takes the token out of the address bar.
 *
 * @returns the token, also when asked again later; `null` when the link had none, or something that can't be one.
 */
export function takeInviteToken(): string | null {
  const { hash, pathname } = window.location;
  if (hash) {
    const value = hash.slice(1);
    held = /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
    window.history.replaceState(null, '', pathname);
  }
  return held;
}
