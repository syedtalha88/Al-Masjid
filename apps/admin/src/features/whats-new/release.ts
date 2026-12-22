// "What's new" in the admin app (T9.8, DECISIONS #218). To announce a release: replace the notes in
// `components/WhatsNewSheet.tsx` and `admin:whatsNew.*` (four languages) and raise the number by one.
// Apart from the hook, so that the lazy sheet does not pull the validation code into a chunk of its own (`pnpm size`).

/** The release the bundled notes belong to. Raise it only together with new notes. */
export const WHATS_NEW_RELEASE = 1;

/** localStorage: the newest release seen in this browser. */
export const WHATS_NEW_KEY = 'mc.admin.whatsNew';

/** Remembers in this browser (never sent anywhere) that the current notes were seen. */
export function markWhatsNewSeen(): void {
  try {
    window.localStorage.setItem(WHATS_NEW_KEY, String(WHATS_NEW_RELEASE));
  } catch {
    // Private mode / storage blocked: nothing is remembered, and nothing is shown by itself either.
  }
}
