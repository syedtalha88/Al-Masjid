// @vitest-environment jsdom
import { buildUpiUri } from '@mc/domain/upi';
import { createI18n, type Locale } from '@mc/i18n';
import { I18nProvider } from '@mc/i18n/react';
import { ToastProvider } from '@mc/ui/components';
import { MotionProvider } from '@mc/ui/motion';
import { qrMatrix, qrPath } from '@mc/ui/qr';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';

import UpiQrSheet from '../UpiQrSheet.tsx';

// F99, DECISIONS #248: the direction of a name is a matter of the screen only. What pays — the UPI ID, the payee name,
// the note — is shown, copied and encoded exactly as stored, without invisible direction marks.

const MARKS = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;
const PAYMENT = { vpa: 'testmasjid@okexample', payeeName: 'Test Masjid Delta کمیٹی مسجد' };
const NOTE = '10:00 AM سے پانی کا انتظام';

beforeAll(() => {
  window.matchMedia = vi.fn((query: string) => ({
    matches: true, // reduced motion: nothing to wait for
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => true,
  }));
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
});
afterEach(cleanup);

it.each<Locale>(['ur', 'en'])('UPI ID, payee name and QR code are exactly the stored ones (%s)', async (locale) => {
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const i18n = await createI18n(locale, ['common', 'content']);
  render(
    <I18nProvider instance={i18n} initialLocale={locale}>
      <MotionProvider>
        <ToastProvider>
          <UpiQrSheet open onClose={() => undefined} payment={PAYMENT} note={NOTE} />
        </ToastProvider>
      </MotionProvider>
    </I18nProvider>,
  );

  expect(document.querySelector('[data-vpa]')?.textContent).toBe(PAYMENT.vpa);
  const name = screen.getByText(PAYMENT.payeeName);
  expect(name.textContent).toBe(PAYMENT.payeeName);
  expect(name.getAttribute('dir')).toBe('rtl');

  const link = buildUpiUri({ ...PAYMENT, note: NOTE });
  expect(decodeURIComponent(link)).toBe(`upi://pay?pa=${PAYMENT.vpa}&pn=${PAYMENT.payeeName}&tn=${NOTE}&cu=INR`);
  expect(decodeURIComponent(link)).not.toMatch(MARKS);
  const paths = [...document.querySelectorAll('[data-upi-sheet] path')].map((path) => path.getAttribute('d'));
  expect(paths).toContain(qrPath(qrMatrix(link)));

  fireEvent.click(screen.getByRole('button', { name: i18n.t('content:campaign.qr.copy'), hidden: true }));
  expect(writeText).toHaveBeenCalledWith(PAYMENT.vpa);
});
