import { describe, expect, it } from 'vitest';

import { createDeviceStore, initialDeviceState, memoryBackend, migrateDeviceState } from '../device/store.ts';
import { markWhatsNewSeen, WHATS_NEW_RELEASE, whatsNewDue } from '../whats-new.ts';

// T9.8 "What's new" (DECISIONS #218): shown once per release, never on a first install; the mark stays in the device
// document.
const onboardedAt = '2026-10-01T00:00:00.000Z';

describe("what's new: due", () => {
  it('after an update only', () => {
    expect(whatsNewDue({})).toBe(false); // onboarding still to come
    expect(whatsNewDue({ onboardedAt })).toBe(true); // used the app before the notes existed
    expect(whatsNewDue({ onboardedAt, whatsNewSeen: WHATS_NEW_RELEASE - 1 })).toBe(true);
    expect(whatsNewDue({ onboardedAt, whatsNewSeen: WHATS_NEW_RELEASE })).toBe(false);
    expect(whatsNewDue({ onboardedAt, whatsNewSeen: WHATS_NEW_RELEASE + 1 })).toBe(false); // rolled back
  });

  it('closing the sheet is remembered across starts; a repeat writes nothing', async () => {
    const backend = memoryBackend({ device: { ...initialDeviceState('ur'), onboardedAt } });
    const store = createDeviceStore(backend, 'en');
    await store.load();
    await markWhatsNewSeen(store);
    const seen = store.current();
    expect(seen).toMatchObject({ locale: 'ur', whatsNewSeen: WHATS_NEW_RELEASE });
    await markWhatsNewSeen(store);
    expect(store.current()).toBe(seen);
    const again = createDeviceStore(backend, 'en');
    await again.load();
    expect(whatsNewDue(again.current())).toBe(false);
  });

  it('a stored number that is not a release number is refused like any other bad data', () => {
    const state = { ...initialDeviceState('en'), onboardedAt };
    expect(migrateDeviceState({ ...state, whatsNewSeen: 3 }, 'en').reset).toBe(false);
    for (const whatsNewSeen of [-1, 1.5, '1', 10_000]) {
      expect(migrateDeviceState({ ...state, whatsNewSeen }, 'en').reset).toBe(true);
    }
  });
});
