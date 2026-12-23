import { useMockNetwork as mockNetwork } from '@mc/shared/testing/msw';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { createApiClient } from '../api/client.ts';
import { PERSISTED_ROOTS, queryKeys } from '../api/keys.ts';
import { bundleQuery, feedQuery, previousBundle, pruneStaleVersions, versionsQuery } from '../api/queries.ts';
import { memoryBackend } from '../device/store.ts';
import { createQueryClient, createQueryPersistence, shouldPersistQuery } from '../query/persist.ts';

// T2.3: versions poller → targeted invalidation (a new content version re-targets exactly the changed masjids; old
// versions are pruned), and the persisted cache.

const BASE = 'https://app.test/api/v1';
const A = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d';
const B = '1b2c3d4e-5f6a-4b7c-9d8e-9f0a1b2c3d4e';
const server = mockNetwork();
const api = createApiClient({ base: BASE, credentials: () => undefined, backoff: () => Promise.resolve() });
const suspended = (v: number) => HttpResponse.json({ status: 'suspended', v });

describe('versions → versioned bundle/feed queries', () => {
  it('a jump of the version (raised after a repair, round C H1) replaces everything kept under the old one', async () => {
    const JUMPED = 9_007_195_254_740_991; // 16 digits: the highest the repair script leaves behind is near it
    let v = 500;
    server.use(
      http.get(`${BASE}/masjids/versions`, () => HttpResponse.json({ [A]: { v, status: 'active' } })),
      http.get(`${BASE}/masjids/:id/bundle`, ({ request }) =>
        suspended(Number(new URL(request.url).searchParams.get('v'))),
      ),
      http.get(`${BASE}/masjids/:id/feed`, () => HttpResponse.json({ items: [], next: null })),
    );
    const client = createQueryClient();
    await client.query(versionsQuery(api, [A]));
    await client.query(bundleQuery(api, A, 500));
    await client.query(feedQuery(api, A, 500, 'brothers'));
    client.setQueryData(queryKeys.ruqyah(A, 500), { sections: [] });
    client.setQueryData(queryKeys.needy(A, 500), { people: [] });
    v = JUMPED;
    await client.invalidateQueries({ queryKey: queryKeys.versions([A]) });
    const versions = await client.query(versionsQuery(api, [A]));
    expect(versions[A]?.v).toBe(JUMPED);
    await client.query(bundleQuery(api, A, JUMPED));
    pruneStaleVersions(client, versions);
    expect(client.getQueryData(queryKeys.bundle(A, JUMPED))).toEqual({ status: 'suspended', v: JUMPED });
    for (const key of [
      queryKeys.bundle(A, 500),
      queryKeys.feed(A, 500, 'brothers'),
      queryKeys.ruqyah(A, 500),
      queryKeys.needy(A, 500),
    ])
      expect(client.getQueryData(key)).toBeUndefined();
  });

  it('a changed version fetches only that masjid again and prunes its old version', async () => {
    let version = { [A]: 3, [B]: 7 };
    const bundles: string[] = [];
    server.use(
      http.get(`${BASE}/masjids/versions`, () =>
        HttpResponse.json(Object.fromEntries(Object.entries(version).map(([id, v]) => [id, { v, status: 'active' }]))),
      ),
      http.get(`${BASE}/masjids/:id/bundle`, ({ params, request }) => {
        const v = Number(new URL(request.url).searchParams.get('v'));
        bundles.push(`${String(params['id'])}@${String(v)}`);
        return suspended(v);
      }),
      http.get(`${BASE}/masjids/:id/feed`, () => HttpResponse.json({ items: [], next: null })),
    );
    const client = createQueryClient();
    const load = async () => {
      const versions = await client.query(versionsQuery(api, [B, A]));
      pruneStaleVersions(client, versions);
      for (const id of [A, B]) {
        const v = versions[id]?.v ?? 0;
        await client.query(bundleQuery(api, id, v));
        await client.query(feedQuery(api, id, v, 'brothers'));
      }
      pruneStaleVersions(client, versions); // Home again once the new bundles are in (old ones were placeholders)
    };
    await load();
    expect(bundles).toEqual([`${A}@3`, `${B}@7`]);
    // Same versions: nothing refetched (immutable per version).
    await client.invalidateQueries({ queryKey: queryKeys.versions([A, B]) });
    await load();
    expect(bundles).toHaveLength(2);
    // A changes: only A is fetched again, its v3 queries are pruned.
    version = { [A]: 4, [B]: 7 };
    await client.invalidateQueries({ queryKey: queryKeys.versions([A, B]) });
    await load();
    expect(bundles).toEqual([`${A}@3`, `${B}@7`, `${A}@4`]);
    expect(client.getQueryData(queryKeys.bundle(A, 3))).toBeUndefined();
    expect(client.getQueryData(queryKeys.feed(A, 3, 'brothers'))).toBeUndefined();
    expect(client.getQueryData(queryKeys.bundle(A, 4))).toEqual({ status: 'suspended', v: 4 });
    expect(client.getQueryData(queryKeys.bundle(B, 7))).toBeDefined();
  });

  it('versions keys do not depend on the order of ids; polling is disabled without follows', () => {
    expect(queryKeys.versions([A, B])).toEqual(queryKeys.versions([B, A]));
    expect(versionsQuery(api, []).enabled).toBe(false);
    expect(versionsQuery(api, [A]).refetchInterval).toBe(60_000);
    const client = createQueryClient();
    client.setQueryData(['other', A, 1], 'x');
    expect(pruneStaleVersions(client, { [A]: { v: 9, status: 'active' } })).toBe(0);
  });
});

describe('persisted cache (01 §5.6)', () => {
  it('persists only successful queries of the content roots', () => {
    expect(shouldPersistQuery({ queryKey: ['bundle', A, 1], state: { status: 'success' } })).toBe(true);
    expect(shouldPersistQuery({ queryKey: ['bundle', A, 1], state: { status: 'error' } })).toBe(false);
    expect(shouldPersistQuery({ queryKey: ['serverFollows'], state: { status: 'success' } })).toBe(false);
    expect(PERSISTED_ROOTS.has('device')).toBe(false);
  });

  it('writes each changed query on its own (batched), restores fresh entries of this release only', async () => {
    vi.useFakeTimers();
    try {
      const backend = memoryBackend({ queries: { legacy: true } });
      const persistence = createQueryPersistence(backend, { buster: 'r1', throttleMs: 1000, now: () => 1_000_000 });
      const client = createQueryClient();
      const stop = persistence.start(client);
      client.setQueryData(queryKeys.bundle(A, 1), { status: 'suspended', v: 1 });
      client.setQueryData(queryKeys.feed(A, 1, 'brothers'), { items: [], next: null });
      client.setQueryData(['serverFollows'], { follows: [] }); // not a persisted root
      expect(await backend.entries()).toHaveLength(1); // nothing written yet (throttled)
      await vi.advanceTimersByTimeAsync(1000);
      const keys = (await backend.entries()).map(([key]) => key).filter((key) => key.startsWith('q:'));
      expect(keys).toHaveLength(2);

      // A second change writes only that query.
      const written: string[] = [];
      const spy = {
        ...backend,
        setMany: (entries: readonly (readonly [string, unknown])[]) => {
          written.push(...entries.map(([key]) => key));
          return backend.setMany(entries);
        },
      };
      stop();
      const again = createQueryPersistence(spy, { buster: 'r1', throttleMs: 1000, now: () => 1_000_000 });
      const stopAgain = again.start(client);
      client.setQueryData(queryKeys.bundle(A, 1), { status: 'suspended', v: 1 });
      await vi.advanceTimersByTimeAsync(1000);
      expect(written).toEqual([keys.find((key) => key.includes('bundle'))]);
      // Removing a query deletes its entry.
      client.removeQueries({ queryKey: queryKeys.feed(A, 1, 'brothers') });
      await vi.advanceTimersByTimeAsync(1000);
      stopAgain();
      expect((await backend.entries()).filter(([key]) => key.startsWith('q:'))).toHaveLength(1);

      // Restore: this release, within 30 days → hydrated; the legacy whole-cache key is dropped.
      const restored = createQueryClient();
      await createQueryPersistence(backend, { buster: 'r1', now: () => 1_000_000 }).restore(restored);
      expect(restored.getQueryData(queryKeys.bundle(A, 1))).toEqual({ status: 'suspended', v: 1 });
      expect(await backend.get('queries')).toBeUndefined();
      // Another release, or too old → dropped.
      const other = createQueryClient();
      await createQueryPersistence(backend, { buster: 'r2' }).restore(other);
      expect(other.getQueryData(queryKeys.bundle(A, 1))).toBeUndefined();
      expect(await backend.entries()).toHaveLength(0);
      // A broken store is just no cache.
      const failing = createQueryPersistence(
        {
          get: () => Promise.reject(new Error('x')),
          set: () => Promise.reject(new Error('x')),
          del: () => Promise.reject(new Error('x')),
          entries: () => Promise.reject(new Error('x')),
          setMany: () => Promise.reject(new Error('x')),
          delMany: () => Promise.reject(new Error('x')),
        },
        { buster: 'r1' },
      );
      await failing.restore(createQueryClient());
      const stopFailing = failing.start(client);
      client.setQueryData(queryKeys.bundle(A, 1), { status: 'suspended', v: 1 });
      await vi.advanceTimersByTimeAsync(1000);
      stopFailing();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a new bundle version keeps the screen (T3.3)', () => {
  it("the placeholder is the same masjid's newest older bundle — never another masjid's", () => {
    const client = createQueryClient();
    client.setQueryData(queryKeys.bundle(A, 2), { status: 'suspended', v: 2 });
    client.setQueryData(queryKeys.bundle(A, 3), { status: 'suspended', v: 3 });
    client.setQueryData(queryKeys.bundle(B, 9), { status: 'suspended', v: 9 });
    expect(previousBundle(client, A, 4)).toEqual({ status: 'suspended', v: 3 });
    expect(previousBundle(client, A, 3)).toEqual({ status: 'suspended', v: 2 });
    expect(previousBundle(client, A, 2)).toBeUndefined();
    expect(previousBundle(client, B, 7)).toBeUndefined(); // only older versions
  });

  it('pruning keeps the old bundle until the new version has loaded, then drops it', () => {
    const client = createQueryClient();
    client.setQueryData(queryKeys.bundle(A, 3), { status: 'suspended', v: 3 });
    client.setQueryData(queryKeys.feed(A, 3, 'brothers'), { items: [], next: null });
    const versions = { [A]: { v: 4, status: 'active' as const } };
    expect(pruneStaleVersions(client, versions)).toBe(1); // the feed goes, the bundle is the placeholder
    expect(client.getQueryData(queryKeys.bundle(A, 3))).toBeDefined();
    client.setQueryData(queryKeys.bundle(A, 4), { status: 'suspended', v: 4 });
    expect(pruneStaleVersions(client, versions)).toBe(1);
    expect(client.getQueryData(queryKeys.bundle(A, 3))).toBeUndefined();
  });
});

describe('opened posts follow their masjid version (PHASE_08 T8.2)', () => {
  it("a masjid's new version marks its opened posts stale; other masjids' posts are left alone", () => {
    const client = createQueryClient();
    const detail = (masjidId: string) => ({ item: { masjidId, publicId: 'x' }, masjid: null });
    client.setQueryData(queryKeys.item('postOfA0001', 'brothers'), detail(A));
    client.setQueryData(queryKeys.item('postOfB0001', 'brothers'), detail(B));
    client.setQueryData(['feed', A, 3, 'brothers'], { items: [], next: null });
    client.setQueryData(['feed', B, 7, 'brothers'], { items: [], next: null });
    const stale = (key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated === true;
    pruneStaleVersions(client, { [A]: { v: 3, status: 'active' }, [B]: { v: 7, status: 'active' } });
    expect(stale(queryKeys.item('postOfA0001', 'brothers'))).toBe(false);
    pruneStaleVersions(client, { [A]: { v: 4, status: 'active' }, [B]: { v: 7, status: 'active' } });
    expect(stale(queryKeys.item('postOfA0001', 'brothers'))).toBe(true);
    expect(stale(queryKeys.item('postOfB0001', 'brothers'))).toBe(false);
  });
});
