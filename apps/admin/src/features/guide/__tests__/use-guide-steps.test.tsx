// @vitest-environment jsdom
import { createI18n, type Locale, LOCALES } from '@mc/i18n';
import { I18nProvider } from '@mc/i18n/react';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { GUIDE_STEPS, useGuideSteps } from '../hooks/use-guide-steps.ts';

const HOST = 'admin.example.org';

async function stepsIn(locale: Locale) {
  const i18n = await createI18n(locale, ['common', 'admin', 'guide']);
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <I18nProvider instance={i18n} initialLocale={locale}>
      {children}
    </I18nProvider>
  );
  return { i18n, steps: renderHook(() => useGuideSteps(HOST), { wrapper }).result.current };
}

// PHASE_09 T9.8: the guide names the app's own buttons and screens, in every language.
describe('useGuideSteps', () => {
  it.each(LOCALES)('six complete steps that quote the app’s own labels (%s)', async (locale) => {
    const { i18n, steps } = await stepsIn(locale);
    expect(steps.map((step) => step.key)).toEqual([...GUIDE_STEPS]);
    const quoted = {
      signIn: ['invite.create', 'login.button'],
      times: ['home.tiles.prayerTimes', 'timings.save'],
      notice: ['home.tiles.notice', 'notice.publish'],
      fix: ['home.groups.myMasjid', 'home.tiles.myPosts', 'posts.edit', 'posts.delete'],
      poster: [],
      help: [],
    } as const;
    for (const step of steps) {
      expect(step.title).not.toBe('');
      const text = step.lines.join('\n');
      expect(text, 'no missing key or unfilled placeholder').not.toMatch(/[{}]|\w+\.(title|open|next)\b/u);
      for (const key of quoted[step.key]) expect(text).toContain(i18n.t(key, { ns: 'admin' }));
    }
  });

  it('keeps the address left-to-right inside Urdu', async () => {
    const { steps } = await stepsIn('ur');
    expect(steps[0]?.lines.join('\n')).toContain(`\u2066${HOST}\u2069`);
  });
});
