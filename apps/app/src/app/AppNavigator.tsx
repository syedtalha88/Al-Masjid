import { useTranslation } from '@mc/i18n/react';
import { navigation } from '@mc/ui/motion';
import {
  HomeIcon,
  MasjidsIcon,
  type NavConfig,
  type NavigatorApi,
  SettingsIcon,
  StackNavigator,
  TabBar,
  tanstackAdapter,
  UpdatesIcon,
} from '@mc/ui/navigation';
import { useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect, useMemo } from 'react';

import { useLaunchLinks } from '../lib/launch.ts';
import { usePushBridge } from '../lib/push-bridge.ts';
import { useUnseenCount } from '../lib/unseen.ts';
import { NotFoundScreen } from './NotFoundScreen.tsx';
import { PrivacyRecheck } from './PrivacyRecheck.tsx';
import { PushAsk } from './PushAsk.tsx';
import { RouteError } from './RouteError.tsx';
import { RoutePending } from './RoutePending.tsx';
import { WhatsNew } from './WhatsNew.tsx';

/** Musalli app navigation (07 Navigation map): four tab roots + the Scan and Qibla modals. */
export const NAV_CONFIG: NavConfig = {
  tabs: [
    { id: 'home', path: '/' },
    { id: 'masjids', path: '/masjids' },
    { id: 'updates', path: '/updates' },
    { id: 'settings', path: '/settings' },
  ],
  modalPaths: ['/scan', '/qibla'],
};

// Stable props for the navigator's screen slots: new elements / functions on every render defeated their memo, so each
// router update re-rendered every mounted screen synchronously (≈ 50 ms at 4× CPU on push / pop — F46).
const PENDING = <RoutePending />;
const errorFallback = ({ reset }: { readonly reset: () => void }) => <RouteError reset={reset} />;

/** Root of the musalli app: the stack navigator renders every screen; the router owns URLs and history. */
export function AppNavigator() {
  const router = useRouter();
  const adapter = useMemo(() => tanstackAdapter(router), [router]);
  const { i18n } = useTranslation();
  // Strings of the Scan modal and Masjid Detail load while idle (like their code — StackNavigator), so they open at once.
  useEffect(() => {
    const load = () => {
      void i18n.loadNamespaces(['follow', 'masjid']);
    };
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(load);
      return () => {
        window.cancelIdleCallback(handle);
      };
    }
    const timer = setTimeout(load, navigation.idlePreloadDelayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [i18n]);
  return (
    <StackNavigator
      adapter={adapter}
      config={NAV_CONFIG}
      pendingFallback={PENDING}
      errorFallback={errorFallback}
      notFound={NotFoundScreen}
      tabBar={MusalliTabBar}
    />
  );
}

/** Home · My Masjids · [Scan] · Updates · Settings (06 §6). */
function MusalliTabBar({ api }: { readonly api: NavigatorApi }) {
  const { t } = useTranslation();
  const unseen = useUnseenCount();
  const modalOpen = useRouterState({ select: (state) => NAV_CONFIG.modalPaths.includes(state.location.pathname) });
  // The tab bar lives as long as the navigator and holds its api: links that launch the open app land here (T2.13),
  // and so do tapped notifications (T4.3).
  useLaunchLinks(api, NAV_CONFIG);
  usePushBridge(api, unseen);
  return (
    <>
      <PushAsk hold={modalOpen} />
      <PrivacyRecheck />
      <WhatsNew />
      <TabBar
        api={api}
        label={t('tabs.label')}
        start={[
          { id: 'home', label: t('tabs.home'), Icon: HomeIcon },
          { id: 'masjids', label: t('tabs.myMasjids'), Icon: MasjidsIcon },
        ]}
        end={[
          { id: 'updates', label: t('tabs.updates'), Icon: UpdatesIcon, ...(unseen > 0 ? { badge: unseen } : {}) },
          { id: 'settings', label: t('tabs.settings'), Icon: SettingsIcon },
        ]}
        scan={{ label: t('tabs.scan'), href: '/scan' }}
      />
    </>
  );
}
