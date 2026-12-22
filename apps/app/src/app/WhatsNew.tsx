// "What's new" after an update (T9.8, DECISIONS #218). It gives way to what matters more: the privacy notice (which
// needs `/config`, so the notes wait for that answer; offline the notice never prompts) and the notifications question.
import { WhatsNewPrompt } from '@mc/ui/pwa';
import { useQuery } from '@tanstack/react-query';

import { configQuery } from '../lib/api/queries.ts';
import { useAppData, useDeviceSelector } from '../lib/data.tsx';
import { privacyRecheck } from '../lib/device/privacy-notice.ts';
import { pushPromptPossible } from '../lib/platform.ts';
import { whatsNewDue } from '../lib/whats-new.ts';
import { pushAskDue } from './PushAsk.tsx';

const loadSheet = async () => (await import('../features/settings/WhatsNewSheet.tsx')).default;

export function WhatsNew() {
  const { api } = useAppData();
  const due = useDeviceSelector(whatsNewDue);
  const config = useQuery({ ...configQuery(api), enabled: due });
  const serverVersion = config.data?.legalVersions.privacy;
  const hold = useDeviceSelector(
    (state) => privacyRecheck(state, serverVersion, new Date()) !== null || (pushAskDue(state) && pushPromptPossible()),
  );
  return <WhatsNewPrompt due={due && config.fetchStatus !== 'fetching'} hold={hold} load={loadSheet} />;
}
