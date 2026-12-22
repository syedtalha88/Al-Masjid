// "What's new" in the admin app (T9.8, DECISIONS #218): the notes of the current release — opened by itself once after
// an update (`app/WhatsNew.tsx`) and from My account. Each note names a feature that is in the app today.
import { useTranslation } from '@mc/i18n/react';
import { type WhatsNewItem, WhatsNewSheet as NotesSheet } from '@mc/ui/components';
import { InfoIcon, PlayCircleIcon, SearchIcon } from '@mc/ui/icons';
import type { WhatsNewContentProps } from '@mc/ui/pwa';

import { markWhatsNewSeen } from '../release.ts';

export default function WhatsNewSheet({ open, onClose }: WhatsNewContentProps) {
  const { t } = useTranslation('admin');
  const items: readonly WhatsNewItem[] = [
    {
      key: 'voice',
      icon: <PlayCircleIcon size={28} />,
      title: t('whatsNew.voice.title'),
      body: t('whatsNew.voice.body'),
    },
    {
      key: 'search',
      icon: <SearchIcon size={28} />,
      title: t('whatsNew.search.title'),
      body: t('whatsNew.search.body'),
    },
    {
      key: 'guide',
      icon: <InfoIcon size={28} />,
      tone: 'sun',
      title: t('guide.title'),
      body: t('whatsNew.guide.body'),
    },
  ];
  return (
    <NotesSheet
      open={open}
      onClose={() => {
        markWhatsNewSeen();
        onClose();
      }}
      title={t('whatsNew.title')}
      doneLabel={t('whatsNew.done')}
      items={items}
    />
  );
}
