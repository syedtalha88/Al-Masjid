// The versions poller (01 §5.2) — its own module so TanStack's query observer is not part of the app entry (PROGRESS F43):
// screens that show masjid content load it with their chunk.
import type { MasjidVersions } from '@mc/shared/contracts/public';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';

import { pruneStaleVersions, versionsQuery } from './api/queries.ts';
import { useAppData, useFollowedIds } from './data.tsx';

/**
 * The content versions of the followed masjids — polled on focus and every 60 s while visible; prunes cached queries
 * of older versions whenever new versions arrive.
 *
 * @param only - masjids a screen needs: when all are followed, the shared poll of the followed masjids answers;
 *   otherwise (a masjid opened from a link) these ids get their own poll.
 */
export function useMasjidVersions(only?: readonly string[]): {
  readonly versions: MasjidVersions | undefined;
  /** `error` only when no versions are known at all (first open offline); cached versions keep working. */
  readonly failed: boolean;
  /** Checks the versions now (pull-to-refresh); resolves when the answer is in. */
  readonly refresh: () => Promise<void>;
  /** Asks the server now, unless a question is already on its way (stable between renders). */
  readonly ask: () => void;
} {
  const { api, queryClient } = useAppData();
  const followed = useFollowedIds();
  const ids = only?.some((id) => !followed.includes(id)) ? only : followed;
  const query = useQuery({ ...versionsQuery(api, ids), placeholderData: (previous) => previous });
  useEffect(() => {
    if (query.data) pruneStaleVersions(queryClient, query.data);
  }, [query.data, queryClient]);
  const { refetch } = query;
  const ask = useCallback(() => {
    void refetch({ cancelRefetch: false });
  }, [refetch]);
  return {
    versions: query.data,
    failed: query.isError && query.data === undefined,
    refresh: async () => {
      await refetch();
    },
    ask,
  };
}
