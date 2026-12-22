// "What's new" in the musalli app (T9.8, DECISIONS #218): the notes of the current release — opened by itself once
// after an update (`app/WhatsNew.tsx`) and from Settings → About. Each note names a feature that is in the app today.
import { useTranslation } from '@mc/i18n/react';
import { type WhatsNewItem, WhatsNewSheet as NotesSheet } from '@mc/ui/components';
import { BellIcon, CompassIcon, PlayCircleIcon } from '@mc/ui/icons';
import type { WhatsNewContentProps } from '@mc/ui/pwa';

import { useAppData } from '../../lib/data.tsx';
import { markWhatsNewSeen } from '../../lib/whats-new.ts';

export default function WhatsNewSheet({ open, onClose }: WhatsNewContentProps) {
  const { t, ready } = useTranslation('settings');
  const { t: tc } = useTranslation();
  const { store } = useAppData();
  if (!ready) return null;
  const items: readonly WhatsNewItem[] = [
    {
      key: 'voice',
      icon: <PlayCircleIcon size={28} />,
      title: t('whatsNew.voice.title'),
      body: t('whatsNew.voice.body'),
    },
    {
      key: 'qibla',
      icon: <CompassIcon size={28} />,
      tone: 'sun',
      title: t('whatsNew.qibla.title'),
      body: t('whatsNew.qibla.body'),
    },
    {
      key: 'opened',
      icon: <BellIcon size={28} />,
      title: t('whatsNew.opened.title'),
      body: t('whatsNew.opened.body', { updates: tc('tabs.updates') }),
    },
  ];
  return (
    <NotesSheet
      open={open}
      onClose={() => {
        void markWhatsNewSeen(store);
        onClose();
      }}
      title={t('whatsNew.title')}
      doneLabel={t('whatsNew.done')}
      items={items}
    />
  );
}
