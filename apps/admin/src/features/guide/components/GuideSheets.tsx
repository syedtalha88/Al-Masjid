import { formatPhone } from '@mc/domain/phone';
import type { Locale } from '@mc/i18n/locales';
import { directionOf } from '@mc/i18n/locales';
import { useLocale, useTranslation } from '@mc/i18n/react';
import { BRAND } from '@mc/shared/brand';
import { MosqueIcon } from '@mc/ui/icons';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';

import { SupportLink } from '../../auth/components/SupportLink.tsx';
import { useAuthMethods } from '../../auth/hooks/use-auth-methods.ts';
import { type GuideStep, useGuideSteps } from '../hooks/use-guide-steps.ts';
import { GuidePicture } from './GuidePictures.tsx';

/** Printed line heights: Devanagari and Telugu need taller lines than Latin, Nastaliq much taller (06 §3). */
const LEADING: Readonly<Record<Locale, string>> = {
  en: 'leading-[1.4]',
  hi: 'leading-[1.5]',
  ur: 'leading-[1.9]',
  te: 'leading-[1.5]',
};

/**
 * The quick-start guide in the surrounding locale scope: a readable list on the screen, and the same steps as one A4
 * sheet for paper (styles.css prints only that copy). Both show the same words, so the fonts the paper needs are
 * already loaded by the screen.
 *
 * @param onShown - told which language is on the page once its strings have loaded.
 */
export function GuideSheets({ onShown }: { readonly onShown: (locale: Locale) => void }) {
  const { locale } = useLocale();
  const steps = useGuideSteps(window.location.host);
  const help = useAuthMethods().data?.supportWhatsapp;
  useEffect(() => {
    onShown(locale);
  }, [locale, onShown]);
  return (
    <>
      <ScreenGuide locale={locale} steps={steps} help={help} />
      {createPortal(
        <div data-guide-print>
          <PaperGuide locale={locale} steps={steps} help={help} />
        </div>,
        document.body,
      )}
    </>
  );
}

interface GuideProps {
  readonly locale: Locale;
  readonly steps: readonly GuideStep[];
  /** The team's WhatsApp number (F78); without one the paper has a line to write it on. */
  readonly help: string | undefined;
}

function ScreenGuide({ locale, steps, help }: GuideProps) {
  const { t } = useTranslation('guide');
  return (
    <ol
      lang={locale}
      dir={directionOf(locale)}
      data-guide={locale}
      // The guide's own language, at the admin app's text size (.mc-preview alone is the musalli size).
      className="mc-preview flex flex-col gap-4 [--mc-size-bump:0.125rem]"
    >
      {steps.map((step, index) => (
        <li
          key={step.key}
          data-guide-step={step.key}
          className="flex flex-col items-center gap-4 rounded-lg bg-surface p-4 shadow-e1 sm:flex-row sm:items-start"
        >
          <GuidePicture step={step.key} />
          <div className="flex w-full min-w-0 flex-col gap-3">
            <h2 className="flex items-center gap-3 type-title2 text-text">
              <StepNumber n={index + 1} className="size-10 type-headline" />
              {step.title}
            </h2>
            <Lines lines={step.lines} className="gap-2 type-body" />
            {step.key === 'help' && help ? <SupportLink number={help} label={t('help.number')} /> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

function PaperGuide({ locale, steps, help }: GuideProps) {
  const { t } = useTranslation('guide');
  const { t: ta } = useTranslation('admin');
  return (
    <article
      lang={locale}
      dir={directionOf(locale)}
      data-guide-sheet={locale}
      className={`mc-preview flex h-[297mm] w-[210mm] flex-col gap-[4mm] overflow-hidden bg-surface px-[10mm] py-[9mm] text-text ${LEADING[locale]}`}
    >
      <header className="flex items-center gap-[4mm]">
        <span className="flex size-[14mm] shrink-0 items-center justify-center rounded-full bg-primary-700 text-on-primary">
          <MosqueIcon size={34} />
        </span>
        <div className={`flex min-w-0 flex-1 flex-col ${LEADING[locale]}`}>
          <h1 className="text-[20pt] font-bold text-primary-700">{ta('guide.title')}</h1>
          <p className="text-[11pt] text-text-secondary">{ta('guide.lead')}</p>
        </div>
      </header>
      <ol className="grid min-h-0 flex-1 grid-cols-2 grid-rows-3 gap-[4mm]">
        {steps.map((step, index) => (
          <li
            key={step.key}
            data-guide-cell={step.key}
            className="flex min-h-0 items-center gap-[3mm] rounded-[3mm] border-[0.3mm] border-border p-[3mm]"
          >
            <GuidePicture step={step.key} />
            <div className="flex min-w-0 flex-1 flex-col gap-[2mm] self-start">
              <h2 className={`flex items-center gap-[2mm] text-[13pt] font-bold ${LEADING[locale]}`}>
                <StepNumber n={index + 1} className="size-[9mm] text-[14pt]" />
                {step.title}
              </h2>
              <Lines lines={step.lines} className={`gap-[1.2mm] text-[10pt] ${LEADING[locale]}`} />
              {step.key === 'help' ? (
                <p className={`flex flex-col text-[10pt] font-semibold ${help ? '' : 'gap-[7mm]'}`}>
                  {t('help.number')}
                  {help ? (
                    <bdi dir="ltr" data-help-number className="self-start text-[13pt]">
                      {formatPhone(help)}
                    </bdi>
                  ) : (
                    <span className="border-b-[0.3mm] border-text" />
                  )}
                </p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <footer className="flex items-center justify-between text-[9pt] leading-[1.4] text-text-secondary">
        <span dir="ltr">{BRAND.adminName}</span>
        <span dir="ltr">{window.location.host}</span>
      </footer>
    </article>
  );
}

function StepNumber({ n, className }: { readonly n: number; readonly className: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-primary-700 leading-none font-bold text-on-primary ${className}`}
    >
      {n}
    </span>
  );
}

function Lines({ lines, className }: { readonly lines: readonly string[]; readonly className: string }) {
  return (
    // A long address (staging) may break anywhere rather than run out of its box.
    <ul className={`flex list-disc flex-col ps-[1.1em] wrap-anywhere marker:text-primary-700 ${className}`}>
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}
