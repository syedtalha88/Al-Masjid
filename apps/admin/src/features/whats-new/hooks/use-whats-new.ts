import { parseWhatsNewRelease } from '@mc/shared/whats-new';
import { useEffect, useState } from 'react';

import { markWhatsNewSeen, WHATS_NEW_KEY, WHATS_NEW_RELEASE } from '../release.ts';

function readSeen(): number | null {
  try {
    return parseWhatsNewRelease(window.localStorage.getItem(WHATS_NEW_KEY));
  } catch {
    return null;
  }
}

/**
 * Whether the notes should show by themselves (T9.8, DECISIONS #218): this browser saw an older release. The first
 * signed-in start on a phone has no number yet — the app cannot tell a new admin from an old one there, so it only
 * stores the current release.
 */
export function useWhatsNewDue(): boolean {
  const [seen] = useState(readSeen);
  useEffect(() => {
    if (seen === null) markWhatsNewSeen();
  }, [seen]);
  return seen !== null && seen < WHATS_NEW_RELEASE;
}
