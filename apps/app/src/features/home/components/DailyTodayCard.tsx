// The dua (or hadith, ayah) of the day on top of Home (07 A2, DECISIONS #254): what a followed masjid shared today, two
// lines of it, with the masjid's name; a tap opens the post. The text is the verified library's, never ours.
import { useLocale, useTranslation } from '@mc/i18n/react';
import type { FeedItem, MasjidProfile } from '@mc/shared/contracts/public';
import { ArabicText, FreeText } from '@mc/ui/components';
import { ItemIcon, itemKind, libraryText } from '@mc/ui/content';
import { Pressable } from '@mc/ui/motion';
import { useNavigator } from '@mc/ui/navigation';

import { masjidName } from '../../../lib/masjid.ts';

export function DailyTodayCard({
  item,
  masjid,
}: {
  readonly item: FeedItem;
  readonly masjid: MasjidProfile | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const navigator = useNavigator();
  const library = item.daily?.library;
  const seconds = item.voice?.durationS ?? 0;
  const text = library ? libraryText(library, locale) : null;
  return (
    <Pressable
      kind="card"
      data-daily-today={item.daily?.kind}
      className="flex w-full flex-col gap-2 rounded-lg bg-mint-50 p-4 text-start shadow-e1"
      onPress={() => {
        navigator.push(`/items/${item.publicId}`);
      }}
    >
      <span className="flex items-center gap-3">
        <ItemIcon item={item} size={44} />
        <span className="flex min-w-0 flex-col">
          <span className="type-headline text-primary-900">{t(`item.${itemKind(item)}`)}</span>
          {masjid ? (
            <span className="truncate type-footnote text-text-secondary">{masjidName(masjid, locale)}</span>
          ) : null}
        </span>
      </span>
      {library && text ? (
        <>
          <ArabicText className="line-clamp-2">{library.arabic}</ArabicText>
          <FreeText className="line-clamp-2 type-callout text-text" lang={text.fallback ? 'en' : undefined}>
            {text.translation}
          </FreeText>
        </>
      ) : (
        <span className="type-callout text-text">
          {t('ui.voice.badge', {
            duration: `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`,
          })}
        </span>
      )}
    </Pressable>
  );
}
