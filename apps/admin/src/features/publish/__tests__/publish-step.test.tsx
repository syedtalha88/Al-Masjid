// @vitest-environment jsdom
// The server refuses a post whose text names a UPI ID (04 R1, DECISIONS #160): publishing and saving an edit both say so
// in the admin's language, in a sentence they can act on. Every flow (notice, hadith / dua of the day, dua) ends here.
import { createI18n, type Locale, LOCALES } from '@mc/i18n';
import { I18nProvider } from '@mc/i18n/react';
import { ProblemError } from '@mc/shared/http';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type * as MasjidApi from '../../home/api/masjid-api.ts';
import { masjidApi } from '../../home/api/masjid-api.ts';
import { PublishStep, SaveStep } from '../PublishStep.tsx';

const show = vi.hoisted(() => vi.fn());
vi.mock('../../home/api/masjid-api.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof MasjidApi>()),
  masjidApi: { quota: vi.fn(), editItem: vi.fn() },
}));
vi.mock('@mc/ui/components', async () => ({
  ...(await vi.importActual<object>('@mc/ui/components')),
  useToast: () => ({ show }),
  Dialog: () => null, // the real one needs `showModal`, which jsdom lacks
}));

const refused = new ProblemError(
  { type: 'about:blank', title: 'Bad Request', status: 400, code: 'PAYMENT_DETAILS_IN_TEXT' },
  undefined,
);

async function shown(locale: Locale, step: ReactNode) {
  const i18n = await createI18n(locale, ['common', 'admin', 'errors']);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <I18nProvider instance={i18n} initialLocale={locale}>
      <QueryClientProvider client={client}>{step}</QueryClientProvider>
    </I18nProvider>,
  );
  return i18n;
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe.each(LOCALES)('a UPI ID in the text (%s)', (locale) => {
  it('publishing says what to remove', async () => {
    vi.mocked(masjidApi.quota).mockRejectedValue(new Error('not needed'));
    const send = vi.fn().mockRejectedValue(refused);
    const i18n = await shown(
      locale,
      <PublishStep masjidId="m1" bodyFor={(notify) => ({ notify })} send={send} onPublished={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: i18n.t('notice.publish', { ns: 'admin' }) }));
    await waitFor(() => {
      expect(show).toHaveBeenCalledWith({ message: expect.stringContaining('UPI ID') as string, tone: 'error' });
    });
    expect(show).toHaveBeenCalledWith({ message: i18n.t('PAYMENT_DETAILS_IN_TEXT', { ns: 'errors' }), tone: 'error' });
  });

  it('saving an edit says the same', async () => {
    vi.mocked(masjidApi.editItem).mockRejectedValue(refused);
    const i18n = await shown(
      locale,
      <SaveStep
        masjidId="m1"
        editing={{ itemId: 'i1', updatedAt: '2026-11-04T06:30:00.000Z' }}
        body={{ type: 'daily_content', libraryId: '0b7f6c2e-1d4a-4f3b-9c8e-2a1b3c4d5e6f' }}
        onSaved={vi.fn()}
        onStale={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: i18n.t('posts.save', { ns: 'admin' }) }));
    await waitFor(() => {
      expect(show).toHaveBeenCalledWith({
        message: i18n.t('PAYMENT_DETAILS_IN_TEXT', { ns: 'errors' }),
        tone: 'error',
      });
    });
  });
});
