import { ErrorBoundary } from '@mc/ui/navigation';
import { lazy, Suspense, useEffect, useState } from 'react';

import { onServerFailure } from '../features/outage/server-failed.ts';

const OutageNotice = lazy(() =>
  import('../features/outage/components/OutageNotice.tsx').then((module) => ({ default: module.OutageNotice })),
);

/** The outage notice (F88). Its code loads with the first request that fails on the server's side, never before. */
export function Outage() {
  const [failed, setFailed] = useState(false);
  useEffect(
    () =>
      onServerFailure(() => {
        setFailed(true);
      }),
    [],
  );
  if (!failed) return null;
  return (
    <ErrorBoundary fallback={() => null}>
      <Suspense fallback={null}>
        <OutageNotice />
      </Suspense>
    </ErrorBoundary>
  );
}
