// @vitest-environment jsdom
// F88: the notice comes when a request failed AND the server says that its database is down; the health address is asked
// rarely; when the database is back the notice goes by itself, and what failed is asked again.
import { noContentSchema as noContent } from '@mc/shared/contracts';
import { ProblemError } from '@mc/shared/http';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Outage } from '../../../app/Outage.tsx';
import { call } from '../../auth/api/auth-api.ts';
import { ASK_AT_MOST_EVERY_MS, LOOK_AGAIN_EVERY_MS } from '../hooks/use-database-down.ts';

vi.mock('@mc/i18n/react', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@mc/ui/observability', () => ({ reportError: vi.fn() }));
vi.mock('@mc/ui/components', async () => ({
  ...(await vi.importActual<object>('@mc/ui/components')),
  // The real one needs `showModal`, which jsdom lacks (its own test: packages/ui).
  BlockingNotice: ({ open, title, children }: { open: boolean; title: string; children: ReactNode }) =>
    open ? (
      <div role="alertdialog" aria-label={title}>
        {children}
      </div>
    ) : null,
}));

type Answer = () => Promise<Response>;
const json = (status: number, body: unknown, type = 'application/json'): Answer => {
  return () => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': type } }));
};
const health = (db: 'ok' | 'down') =>
  json(db === 'ok' ? 200 : 503, { ok: db === 'ok', service: 'api-admin', version: 't', db, redis: 'ok' });
const problem = (status: number, code: string) =>
  json(status, { type: 'about:blank', title: 'x', status, code }, 'application/problem+json');

/** What the two addresses answer now. */
let answers: { health: Answer; page: Answer };
const asked = { health: 0, page: 0 };

beforeEach(() => {
  vi.useFakeTimers();
  answers = { health: health('down'), page: problem(500, 'INTERNAL_ERROR') };
  asked.health = 0;
  asked.page = 0;
  vi.stubGlobal('fetch', (url: string) => {
    const which = url.endsWith('/health') ? 'health' : 'page';
    asked[which] += 1;
    return answers[which]();
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Time goes by; then what follows from it: the notice's code arrives, it shows, it asks, it has the answer. */
const wait = async (ms: number) => {
  await act(() => vi.advanceTimersByTimeAsync(ms));
  await act(() => vi.dynamicImportSettled());
  for (let i = 0; i < 3; i += 1) await act(() => vi.advanceTimersByTimeAsync(1));
};
const notice = () => screen.queryByRole('alertdialog', { name: 'outage.title' });
const request = () => call('/api/admin/page', noContent).catch((error: unknown) => error);

function Page() {
  const page = useQuery({ queryKey: ['page'], queryFn: () => call('/api/admin/page', noContent).then(() => 'loaded') });
  return <p>{page.data ?? 'nothing'}</p>;
}
const open = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Page />
      <Outage />
    </QueryClientProvider>,
  );

describe('the outage notice', () => {
  it('comes with the first failed request and goes when the database is back; the page then loads', async () => {
    open();
    await wait(1_000);
    expect(notice()?.textContent).toBe('outage.bodyoutage.checkoutage.wait');
    expect(asked.health).toBe(1);
    await wait(LOOK_AGAIN_EVERY_MS);
    expect(notice()).not.toBeNull();
    expect(asked.health).toBe(2);

    answers = { health: health('ok'), page: () => Promise.resolve(new Response(null, { status: 204 })) };
    await wait(LOOK_AGAIN_EVERY_MS);
    expect(notice()).toBeNull();
    await wait(100);
    expect(screen.getByText('loaded')).toBeTruthy();
    const before = asked.health;
    await wait(10 * LOOK_AGAIN_EVERY_MS);
    expect(asked.health).toBe(before); // all is well: nobody asks
  });

  it('asks the health address once for many failures, and again later', async () => {
    answers.health = health('ok'); // another fault: nothing to show
    open();
    await wait(1_000);
    for (let i = 0; i < 20; i += 1) await act(request);
    expect(asked.health).toBe(1);
    expect(notice()).toBeNull();

    answers.health = health('down');
    await wait(ASK_AT_MOST_EVERY_MS);
    await act(request);
    await wait(100);
    expect(asked.health).toBe(2);
    expect(notice()).not.toBeNull();
  });

  it.each([
    ['a refusal', problem(403, 'FORBIDDEN')],
    ['read-only mode', problem(503, 'READ_ONLY_MODE')],
    ['no network', () => Promise.reject(new TypeError('failed'))],
  ])('asks nothing after %s', async (_name, page) => {
    answers.page = page;
    open();
    await wait(1_000);
    await act(request);
    await wait(LOOK_AGAIN_EVERY_MS);
    expect(asked.health).toBe(0);
    expect(notice()).toBeNull();
  });

  it('asks after a request that got no answer in time', async () => {
    answers.page = () => new Promise(() => undefined);
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      if (url.endsWith('/health')) return answers.health();
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
      });
    });
    open();
    await wait(16_000);
    expect(notice()).not.toBeNull();
  });

  it('knows nothing when the health address gives no answer: no notice, and one that shows stays', async () => {
    answers.health = json(502, 'Bad gateway', 'text/html');
    open();
    await wait(1_000);
    expect(notice()).toBeNull();
    answers.health = health('down');
    await wait(ASK_AT_MOST_EVERY_MS);
    await act(request);
    await wait(100);
    expect(notice()).not.toBeNull();
    answers.health = () => Promise.reject(new TypeError('failed'));
    await wait(LOOK_AGAIN_EVERY_MS);
    expect(notice()).not.toBeNull();
  });

  it.each([
    ['fails at once', () => Promise.reject(new TypeError('failed'))],
    ['answers something else', json(502, 'Bad gateway', 'text/html')],
  ])('asks as rarely when the health address %s', async (_name, answer) => {
    answers.health = answer;
    open();
    await wait(1_000);
    expect(asked.health).toBe(1);
    for (let i = 0; i < 20; i += 1) await act(request);
    await wait(ASK_AT_MOST_EVERY_MS - 2_000);
    await act(request);
    await wait(100);
    expect(asked.health).toBe(1);
    await wait(2_000);
    for (let i = 0; i < 20; i += 1) await act(request);
    await wait(100);
    expect(asked.health).toBe(2);
  });

  it('asks as rarely when the app comes to the front again and again while the notice shows', async () => {
    open();
    await wait(1_000);
    expect(notice()).not.toBeNull();
    answers.health = () => Promise.reject(new TypeError('failed'));
    await wait(ASK_AT_MOST_EVERY_MS);
    const before = asked.health;
    for (let i = 0; i < 5; i += 1) {
      act(() => {
        window.dispatchEvent(new Event('visibilitychange'));
      });
      await wait(500);
    }
    expect(asked.health).toBe(before + 1);
    expect(notice()).not.toBeNull();
  });

  it('hands the error on to the screen as before', async () => {
    expect(await request()).toBeInstanceOf(ProblemError);
  });
});
