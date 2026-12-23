import { I18nProvider, initialDocumentLocale } from '@mc/i18n/react';
import { ToastProvider } from '@mc/ui/components';
import { MotionProvider } from '@mc/ui/motion';
import { AppSurfaces } from '@mc/ui/pwa';
import { RouterProvider } from '@tanstack/react-router';
import { useState } from 'react';

import { type AppData, createAppData, DataProvider } from '../lib/data.tsx';
import { useServerUnreachable } from '../lib/reachability.ts';
import { AppGate } from './AppGate.tsx';
import { RoutePending } from './RoutePending.tsx';
import { createAppRouter } from './router.tsx';

/** Turnstile site key (`VITE_PUBLIC_TURNSTILE_SITE_KEY`, validated at build by parseClientEnv). */
const siteKey = (): string => {
  const value: unknown = import.meta.env['VITE_PUBLIC_TURNSTILE_SITE_KEY'];
  return typeof value === 'string' ? value : '';
};

/** A Turnstile token — the helper loads only when a registration actually happens. */
const turnstileToken = async (): Promise<string> =>
  (await import('../lib/turnstile.ts')).turnstileTokenSource(siteKey())();

/** Resolves when the browser has nothing better to do (Safari has no idle callback: after a short pause). */
const idle = () =>
  new Promise<void>((resolve) => {
    const done = () => {
      resolve();
    };
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(done, { timeout: 1000 });
    else setTimeout(done, 200);
  });

/**
 * Loads the screens onboarding leads to, Home first and one at a time: all at once, their code ran in one long task just
 * when the first page became usable (T9.3).
 */
async function preloadScreens(router: ReturnType<typeof createAppRouter>): Promise<void> {
  for (const to of ['/', '/masjids', '/updates', '/settings', '/scan'] as const) {
    await idle();
    await router.preloadRoute({ to }).catch(() => undefined);
  }
}

/** The offline banner also shows while API requests get no answer (01 §5.6). */
function Surfaces() {
  return <AppSurfaces unreachable={useServerUnreachable()} />;
}

/**
 * Root providers: motion (lazy features, reduced/lite prefs) → i18n (locale already applied to `<html lang dir>` by
 * `/boot.js`; the first namespaces load as one small JSON chunk) → data (device store read from IndexedDB, persisted
 * TanStack Query cache, registration/follow sync — T2.3) → toasts → onboarding gate (first launch, T2.4) → TanStack Router (owns error boundaries and
 * Suspense) + the offline banner and update-available toast (AppSurfaces, 07 A17).
 */
export function AppProviders({ data }: { readonly data?: AppData }) {
  const [appData] = useState(() => data ?? createAppData({ locale: initialDocumentLocale(), turnstileToken }));
  const [router] = useState(() => createAppRouter(appData.queryClient));
  const [preload] = useState(() => () => void preloadScreens(router));
  return (
    <MotionProvider>
      <I18nProvider fallback={<RoutePending />}>
        <DataProvider data={appData} fallback={<RoutePending />}>
          <ToastProvider>
            <AppGate preload={preload}>
              <RouterProvider router={router} />
            </AppGate>
            <Surfaces />
          </ToastProvider>
        </DataProvider>
      </I18nProvider>
    </MotionProvider>
  );
}
