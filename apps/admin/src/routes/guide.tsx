import { type Locale, LOCALES, NATIVE_NAME } from '@mc/i18n/locales';
import { LocaleScope, useLocale, useTranslation } from '@mc/i18n/react';
import { Button, SegmentedControl, SkeletonText } from '@mc/ui/components';
import { Screen } from '@mc/ui/navigation';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';

import { GuideSheets } from '../features/guide/components/GuideSheets.tsx';
import { usePrintPage } from '../features/print/hooks/use-print-page.ts';

export const Route = createFileRoute('/guide')({
  component: GuideScreen,
});

/**
 * B20 Quick-start guide (PHASE_09 T9.8): the first steps of a masjid admin in pictures, readable on the phone and
 * printed as one A4 page, in any of the four languages (the app's own language first).
 */
function GuideScreen() {
  const { t } = useTranslation('admin');
  const { locale: appLocale } = useLocale();
  const [chosen, setChosen] = useState<Locale>(appLocale);
  const [shown, setShown] = useState<Locale | null>(null);
  usePrintPage('a4');
  return (
    <Screen title={t('guide.title')}>
      <div className="flex flex-col gap-4 pb-10">
        <p className="type-callout text-text-secondary">{t('guide.lead')}</p>
        <SegmentedControl<Locale>
          label={t('guide.language')}
          segments={LOCALES.map((locale) => ({ id: locale, label: NATIVE_NAME[locale] }))}
          value={chosen}
          onChange={setChosen}
        />
        <Button
          size="lg"
          fullWidth
          // The page still shows the previous language until the chosen one has loaded.
          disabled={shown !== chosen}
          onPress={() => {
            // The chosen script's font loads on first use: wait for it, or the print shows fallback glyphs.
            void document.fonts.ready.then(() => {
              window.print();
            });
          }}
        >
          {t('guide.print')}
        </Button>
        <p className="type-footnote text-text-secondary">{t('guide.printHint')}</p>
        <LocaleScope locale={chosen} namespaces={['common', 'admin', 'guide']} fallback={<SkeletonText lines={8} />}>
          <GuideSheets onShown={setShown} />
        </LocaleScope>
      </div>
    </Screen>
  );
}
