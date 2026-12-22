// "What's new" in the musalli app (T9.8, DECISIONS #218). To announce a release: replace the notes in
// `features/settings/WhatsNewSheet.tsx` and `settings:whatsNew.*` (four languages) and raise the number by one.
import type { DeviceState, DeviceStore } from './device/store.ts';

/** The release the bundled notes belong to. Raise it only together with new notes. */
export const WHATS_NEW_RELEASE = 1;

/**
 * Whether this phone still has to see the notes: it finished onboarding before they came. (Onboarding stores the
 * current release, so a first install never gets them; no stored number = the app is older than the notes.)
 */
export const whatsNewDue = (state: Pick<DeviceState, 'onboardedAt' | 'whatsNewSeen'>): boolean =>
  state.onboardedAt !== undefined && (state.whatsNewSeen ?? 0) < WHATS_NEW_RELEASE;

/** Remembers on this phone (never sent anywhere) that the current notes were seen. */
export async function markWhatsNewSeen(store: Pick<DeviceStore, 'current' | 'update'>): Promise<void> {
  if (!whatsNewDue(store.current())) return;
  await store.update((current) => ({ ...current, whatsNewSeen: WHATS_NEW_RELEASE }));
}
