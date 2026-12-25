// C8 review pack, printable (demo plan D2, DECISIONS #196): every entry of one import batch with its Arabic, all four
// translations, reference and source, plus tick boxes and a note line for the scholar. Printing shows only the pack
// (a copy portalled onto <body>, like the QR poster). The scholar's answers come back to the Super Admin, who then
// verifies the batch — nothing here changes any entry.
import { NATIVE_NAME } from '@mc/i18n/locales';
import { Bdi, useTranslation } from '@mc/i18n/react';
import type { SuperLibraryEntry } from '@mc/shared/contracts';
import { ArabicText, Button, EmptyState, FreeText, InfoNote, SkeletonText } from '@mc/ui/components';
import { BookOpenIcon } from '@mc/ui/icons';
import { useScreen } from '@mc/ui/navigation';
import { useInfiniteQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';

import { superApi } from '../features/super/api/super-api.ts';
import { SuperFrame } from '../features/super/components/SuperFrame.tsx';

export const Route = createFileRoute('/super/library/review')({
  component: ReviewPack,
});

const LANGUAGES = ['en', 'hi', 'ur', 'te'] as const;

/** One entry as the scholar reads it on paper. */
function ReviewEntry({ entry, index }: { readonly entry: SuperLibraryEntry; readonly index: number }) {
  const { t } = useTranslation('super');
  return (
    <article className="flex break-inside-avoid flex-col gap-3 border-b border-border py-4">
      <p className="type-subhead text-text">
        {index}. {t(`library.kinds.${entry.kind}`)} · <Bdi>{entry.reference}</Bdi>
      </p>
      <ArabicText variant="body">{entry.arabic}</ArabicText>
      {LANGUAGES.map((language) => {
        const text = entry.translation[language];
        return text ? (
          <div key={language} className="flex flex-col gap-1">
            <p className="type-caption text-text-tertiary">{NATIVE_NAME[language]}</p>
            <FreeText as="p" lang={language} className="type-callout whitespace-pre-line text-text">
              {text}
            </FreeText>
          </div>
        ) : null;
      })}
      <p className="type-caption text-text-tertiary">
        <Bdi>{entry.sourceName}</Bdi>
      </p>
      <p className="type-callout text-text" aria-hidden>
        ☐ {t('library.reviewCorrect')} &nbsp;&nbsp; ☐ {t('library.reviewChange')}
      </p>
      <p className="type-callout text-text" aria-hidden>
        {t('library.reviewNote')} ______________________________________________
      </p>
    </article>
  );
}

function ReviewPack() {
  const { t } = useTranslation('super');
  const { search } = useScreen();
  const batch = search['batch'];
  const list = useInfiniteQuery({
    queryKey: ['super', 'library', 'review', batch],
    queryFn: ({ pageParam, signal }) =>
      superApi.library({ ...(batch ? { batch } : {}), ...(pageParam ? { cursor: pageParam } : {}) }, signal),
    initialPageParam: '',
    getNextPageParam: (page) => page.next,
    enabled: Boolean(batch),
  });
  // The pack is printed whole: keep loading pages until there are none left.
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const rows = list.data?.pages.flatMap((page) => page.entries) ?? [];
  const complete = !list.isPending && !hasNextPage;

  const pack = (
    <>
      <h1 className="type-title2 text-text">{t('library.reviewTitle')}</h1>
      <p className="type-callout text-text-secondary">{t('library.reviewIntro', { count: rows.length })}</p>
      {rows.map((entry, index) => (
        <ReviewEntry key={entry.id} entry={entry} index={index + 1} />
      ))}
    </>
  );

  return (
    <SuperFrame title={t('library.reviewTitle')} section="library">
      {!batch ? (
        <EmptyState illustration={<BookOpenIcon size={48} />} title={t('library.reviewNoBatch')} className="mt-8" />
      ) : !complete ? (
        <SkeletonText lines={8} />
      ) : (
        <div className="flex flex-col gap-4">
          <InfoNote>{t('library.reviewHint')}</InfoNote>
          <Button
            size="lg"
            onPress={() => {
              // Hindi / Urdu / Telugu fonts load on first use: wait for them, or the print shows fallback glyphs.
              void document.fonts.ready.then(() => {
                window.print();
              });
            }}
          >
            {t('library.reviewPrintNow')}
          </Button>
          <div className="flex flex-col">{pack}</div>
          {createPortal(<div data-review-print>{pack}</div>, document.body)}
        </div>
      )}
    </SuperFrame>
  );
}
