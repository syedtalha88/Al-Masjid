import { type NavAdapter, type NavConfig, StackNavigator, tanstackAdapter } from '@mc/ui/navigation';
import { useRouter } from '@tanstack/react-router';
import { type ComponentType, useMemo } from 'react';

import { useSignedInAdmin } from '../features/auth/hooks/use-session.ts';
import { useSelectedMasjid } from '../features/home/hooks/use-selected-masjid.ts';
import { NoAccessScreen } from './NoAccessScreen.tsx';
import { NotFoundScreen } from './NotFoundScreen.tsx';
import { RouteError } from './RouteError.tsx';
import { RoutePending } from './RoutePending.tsx';
import { mayOpenScreen } from './screen-access.ts';

/** Admin app: one stack rooted at the admin Home (tiles arrive in Phase 3), same navigation system (08 §5.12). */
export const NAV_CONFIG: NavConfig = { tabs: [{ id: 'home', path: '/' }], modalPaths: [] };

// Stable props: new elements / functions on every render defeat the screen slots' memo (F46, as in the musalli app).
const PENDING = <RoutePending />;
const errorFallback = ({ reset }: { readonly reset: () => void }) => <RouteError reset={reset} />;

/** The screen, or "no permission" when it is outside the admin's role: asked when it is shown, so a new role counts. */
function guarded(routeId: string, Content: ComponentType): ComponentType {
  return function GuardedScreen() {
    const { admin, masjids } = useSignedInAdmin();
    const { masjid } = useSelectedMasjid(masjids);
    return mayOpenScreen(routeId, admin.role, masjid?.role) ? <Content /> : <NoAccessScreen />;
  };
}

/** The router's adapter with every screen behind {@link guarded}; one component per route, so its screen keeps its state. */
export function guardedAdapter(adapter: NavAdapter): NavAdapter {
  const screens = new Map<string, ComponentType>();
  return {
    ...adapter,
    resolve: (pathname) => {
      const resolved = adapter.resolve(pathname);
      if (!resolved) return null;
      const component = screens.get(resolved.routeId) ?? guarded(resolved.routeId, resolved.component);
      screens.set(resolved.routeId, component);
      return { ...resolved, component };
    },
  };
}

export function AdminNavigator() {
  const router = useRouter();
  const adapter = useMemo(() => guardedAdapter(tanstackAdapter(router)), [router]);
  return (
    <StackNavigator
      adapter={adapter}
      config={NAV_CONFIG}
      pendingFallback={PENDING}
      errorFallback={errorFallback}
      notFound={NotFoundScreen}
    />
  );
}
