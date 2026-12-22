import { WhatsNewPrompt } from '@mc/ui/pwa';

import { useWhatsNewDue } from '../features/whats-new/hooks/use-whats-new.ts';

const loadSheet = async () => (await import('../features/whats-new/components/WhatsNewSheet.tsx')).default;

/**
 * "What's new" after an update (T9.8, DECISIONS #218). Rendered inside the session gate: never over the login, an
 * invite, a registration or the undertaking.
 */
export function WhatsNew() {
  return <WhatsNewPrompt due={useWhatsNewDue()} load={loadSheet} />;
}
