// PHASE_04 T4.3 — the service worker's push handling with its globals mocked: a valid payload becomes the notification
// it describes (tag, lang/dir, same-origin data, badge, open apps told to refresh), an invalid one still shows the
// generic notification in the device's language; a tap focuses an open window (which navigates) or opens one, never
// another origin; a replaced subscription is sent with the device's credentials.
import { PUSH_BODY_MAX } from '@mc/shared/contracts/push';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { pushMessageOf } from '../../lib/sw-protocol.ts';
import {
  BADGE_DELAY_MS,
  FALLBACK_TAG,
  handleNotificationClick,
  handlePush,
  handleSubscriptionChange,
  NOTIFICATION_BADGE,
  NOTIFICATION_ICON,
  type PushWorker,
  type WindowClientLike,
} from '../push.ts';

const MASJID = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const PAYLOAD = {
  v: 1,
  t: 'ٹیسٹ مسجد',
  b: 'Test notice',
  u: '/items/seedA0000001',
  m: MASJID,
  cv: 9,
  tag: 'seedA0000001',
  l: 'ur',
};
const DEVICE = {
  locale: 'te',
  credentials: { deviceId: MASJID, secret: 'S'.repeat(43) },
};

function windowClient(
  url = 'https://app.test/',
  visibilityState: DocumentVisibilityState = 'hidden',
): WindowClientLike & { messages: unknown[]; focused: boolean } {
  const client = {
    url,
    visibilityState,
    messages: [] as unknown[],
    focused: false,
    focus: () => {
      client.focused = true;
      return Promise.resolve(client);
    },
    postMessage: (message: unknown) => {
      client.messages.push(message);
    },
  };
  return client;
}

function worker(windows: WindowClientLike[] = [], countsLate = true) {
  const shown: { title: string; options: unknown }[] = [];
  const opened: string[] = [];
  const badges: number[] = [];
  const mock: PushWorker = {
    origin: 'https://app.test',
    showNotification: (title, options) => {
      shown.push({ title, options });
      return Promise.resolve();
    },
    notificationCount: () => Promise.resolve(shown.length),
    setBadge: (count) => {
      badges.push(count);
      return Promise.resolve();
    },
    countsLate,
    windows: () => Promise.resolve(windows),
    openWindow: (url) => {
      opened.push(url);
      return Promise.resolve(null);
    },
    readDevice: () => Promise.resolve(DEVICE),
  };
  return { mock, shown, opened, badges };
}
const data = (value: unknown) => ({ json: () => value });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
/** `handlePush` (which must end without its timers), then the badge. */
async function push(...args: Parameters<typeof handlePush>): Promise<void> {
  await handlePush(...args);
  await vi.runAllTimersAsync();
}

describe('push event', () => {
  it('a valid payload: its title, body, item tag, RTL for Urdu, same-origin data; badge; open apps refresh', async () => {
    const open = windowClient();
    const { mock, shown, badges } = worker([open]);
    await push(mock, data(PAYLOAD));
    expect(shown).toEqual([
      {
        title: 'ٹیسٹ مسجد',
        options: {
          body: 'Test notice',
          icon: NOTIFICATION_ICON,
          badge: NOTIFICATION_BADGE,
          tag: 'seedA0000001',
          renotify: false,
          lang: 'ur',
          dir: 'ltr', // the notice is English, whatever the language of the phone (F99)
          data: { url: '/items/seedA0000001', masjidId: MASJID, cv: 9 },
        },
      },
    ]);
    expect(badges).toEqual([1]);
    expect(open.messages).toEqual([{ type: 'PUSH_RECEIVED', masjidId: MASJID }]);
  });

  it('lays an Urdu notice that begins with a time out right to left, also on a phone in English (F99)', async () => {
    const { mock, shown } = worker();
    await push(mock, data({ ...PAYLOAD, l: 'en', t: 'Test Masjid Alpha', b: '10:00 AM سے پانی بند\nکل صبح تک' }));
    expect(shown[0]).toMatchObject({
      title: 'Test Masjid Alpha',
      options: { lang: 'en', dir: 'rtl', body: '\u200F\u206610:00 AM\u2069 سے پانی بند\nکل صبح تک' },
    });
  });

  it('the longest text a push may carry is shown whole, only with the marks added; tag and link stay', async () => {
    const { mock, shown } = worker();
    const start = '10:00 AM سے ';
    const b = start + 'پ'.repeat(PUSH_BODY_MAX - start.length);
    await push(mock, data({ ...PAYLOAD, b }));
    expect(shown).toHaveLength(1);
    const { options } = shown[0] as { options: { body: string } };
    expect(options.body.replace(/[\u200F\u2066\u2069]/gu, '')).toBe(b);
    expect(options).toMatchObject({ tag: PAYLOAD.tag, renotify: false, data: { url: PAYLOAD.u } });
  });

  it('a body with nothing to go by keeps the direction of the phone', async () => {
    const { mock, shown } = worker();
    await push(mock, data({ ...PAYLOAD, b: '📢' }));
    expect(shown[0]).toMatchObject({ options: { dir: 'rtl', body: '📢' } });
  });

  it.each([
    ['no data', null],
    ['not JSON', { json: () => JSON.parse('{oops') as unknown }],
    ['another version', data({ ...PAYLOAD, v: 2 })],
    ['a foreign URL', data({ ...PAYLOAD, u: 'https://evil.example/items/seedA0000001' })],
    ['a protocol-relative URL', data({ ...PAYLOAD, u: '//evil.example/x' })],
    ['missing fields', data({ t: 'only a title' })],
  ])(
    '%s: the generic notification is still shown, in the device language, opening Updates',
    async (_label, received) => {
      const open = windowClient();
      const { mock, shown } = worker([open]);
      await push(mock, received);
      expect(shown).toHaveLength(1);
      expect(shown[0]).toMatchObject({
        title: 'మసీదు సమాచారం',
        options: { tag: FALLBACK_TAG, lang: 'te', dir: 'ltr', data: { url: '/updates' } },
      });
      expect(open.messages).toEqual([]);
    },
  );
});

describe('the badge after a push', () => {
  // A browser delivers the next push only when the event of the one before has ended.
  it.each([
    ['Chromium', true, PAYLOAD],
    ['Safari', false, PAYLOAD],
    ['Chromium, unreadable push', true, null],
    ['Safari, unreadable push', false, null],
  ])('%s: the event ends without waiting on a timer, its notification shown', async (_label, countsLate, received) => {
    const { mock, shown } = worker([windowClient()], countsLate);
    await handlePush(mock, data(received)); // the clock stands still: a wait in the event would never end
    expect(shown).toHaveLength(1);
  });

  it('Chromium: the tray is counted once, a while after the last push, never in an event', async () => {
    const { mock, shown, badges } = worker();
    const counting = vi.fn(() => Promise.resolve(shown.length));
    const counted: PushWorker = { ...mock, notificationCount: counting };
    await handlePush(counted, data({ ...PAYLOAD, tag: 'seedA0000001' }));
    await vi.advanceTimersByTimeAsync(BADGE_DELAY_MS - 1);
    await handlePush(counted, data({ ...PAYLOAD, tag: 'seedA0000002' }));
    await vi.advanceTimersByTimeAsync(BADGE_DELAY_MS - 1);
    expect(shown).toHaveLength(2);
    expect(counting).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(counting).toHaveBeenCalledTimes(1);
    expect(badges).toEqual([2]);
  });

  it('Chromium: a push that comes while the worker looks for open apps stops the count', async () => {
    const { mock, shown, badges } = worker();
    const counting = vi.fn(() => Promise.resolve(shown.length));
    let answer: (windows: WindowClientLike[]) => void = () => undefined;
    const windows = vi
      .fn<PushWorker['windows']>(() => Promise.resolve([]))
      .mockResolvedValueOnce([]) // the first push tells open apps
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve))); // its count looks for them
    const counted: PushWorker = { ...mock, notificationCount: counting, windows };
    await handlePush(counted, data(PAYLOAD));
    await vi.advanceTimersByTimeAsync(BADGE_DELAY_MS);
    expect(windows).toHaveBeenCalledTimes(2);
    await handlePush(counted, data({ ...PAYLOAD, tag: 'seedA0000002' }));
    answer([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(counting).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(badges).toEqual([2]); // the second push counts for both
  });

  it('Safari: counted in the event itself, for every push', async () => {
    const { mock, badges } = worker([], false);
    await handlePush(mock, data({ ...PAYLOAD, tag: 'seedA0000001' }));
    expect(badges).toEqual([1]);
    await handlePush(mock, data({ ...PAYLOAD, tag: 'seedA0000002' }));
    expect(badges).toEqual([1, 2]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([true, false])('an app in front sets the badge itself (counts late: %s)', async (countsLate) => {
    const { mock, shown, badges } = worker([windowClient('https://app.test/', 'visible')], countsLate);
    await push(mock, data(PAYLOAD));
    expect(shown).toHaveLength(1);
    expect(badges).toEqual([]);
  });

  it.each([true, false])('a failing badge never fails the push (counts late: %s)', async (countsLate) => {
    const { mock, shown } = worker([], countsLate);
    await push({ ...mock, setBadge: () => Promise.reject(new Error('no badge')) }, data(PAYLOAD));
    await push({ ...mock, notificationCount: () => Promise.reject(new Error('no list')) }, data(PAYLOAD));
    expect(shown).toHaveLength(2);
  });

  it.each([
    ['Chromium, showing it fails', true, 'showNotification', 1],
    ['Chromium, telling open apps fails', true, 'windows', 2],
    ['Safari, showing it fails', false, 'showNotification', 1],
    ['Safari, telling open apps fails', false, 'windows', 2],
  ] as const)('%s: the push reports it, the tray is counted all the same', async (_label, countsLate, part, count) => {
    const { mock, badges } = worker([], countsLate);
    await handlePush(mock, data({ ...PAYLOAD, tag: 'seedA0000001' }));
    badges.length = 0; // Safari has counted the first one already; in Chromium its count is still to come
    vi.spyOn(mock, part).mockRejectedValueOnce(new Error('broken'));
    await expect(handlePush(mock, data({ ...PAYLOAD, tag: 'seedA0000002' }))).rejects.toThrow('broken');
    await vi.runAllTimersAsync();
    expect(badges).toEqual([count]);
  });

  it('a browser without a badge: the tray is never counted', async () => {
    const { mock, shown } = worker();
    const counting = vi.fn(() => Promise.resolve(1));
    const noBadge: PushWorker = { ...mock, notificationCount: counting };
    Reflect.deleteProperty(noBadge, 'setBadge'); // Firefox has none; Chrome on Android has one that does nothing
    await push(noBadge, data(PAYLOAD));
    expect(shown).toHaveLength(1);
    expect(counting).not.toHaveBeenCalled();
  });
});

describe('notificationclick', () => {
  it('an open app window is focused and told to open the item', async () => {
    const open = windowClient('https://app.test/masjids');
    const { mock, opened } = worker([windowClient('https://other.example/'), open]);
    await handleNotificationClick(mock, { url: '/items/seedA0000001', masjidId: MASJID });
    expect(open.focused).toBe(true);
    expect(open.messages).toEqual([{ type: 'PUSH_OPEN', url: '/items/seedA0000001', masjidId: MASJID }]);
    expect(opened).toEqual([]);
    expect(pushMessageOf(open.messages[0])).toEqual(open.messages[0]); // the page accepts it
  });

  it('no window: one opens at the item', async () => {
    const { mock, opened } = worker([]);
    await handleNotificationClick(mock, { url: '/items/seedA0000001' });
    expect(opened).toEqual(['/items/seedA0000001']);
  });

  it.each([
    'https://evil.example/items/seedA0000001',
    '//evil.example/items/seedA0000001',
    '/settings/data',
    'javascript:alert(1)',
    undefined,
  ])('never opens %s — Home instead', async (url) => {
    const { mock, opened } = worker([]);
    await handleNotificationClick(mock, { url });
    expect(opened).toEqual(['/']);
  });
});

describe('pushsubscriptionchange', () => {
  const subscription = {
    toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/new', keys: { p256dh: 'P', auth: 'A' } }),
  };

  it('sends the new subscription with the device credentials', async () => {
    const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
    const sent = await handleSubscriptionChange(
      { readDevice: () => Promise.resolve(DEVICE), fetch: fetcher, apiBase: '/api/v1' },
      { newSubscription: subscription, resubscribe: () => Promise.resolve(null) },
    );
    expect(sent).toBe(true);
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe('/api/v1/devices/me/push');
    expect(init).toMatchObject({
      method: 'PUT',
      headers: { Authorization: `Device ${MASJID}.${'S'.repeat(43)}` },
      credentials: 'omit',
    });
    expect(JSON.parse(typeof init?.body === 'string' ? init.body : '')).toEqual({
      endpoint: 'https://fcm.googleapis.com/fcm/send/new',
      keys: { p256dh: 'P', auth: 'A' },
    });
  });

  it('without a new one the worker subscribes itself; without credentials nothing is sent', async () => {
    const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
    const resubscribe = vi.fn(() => Promise.resolve(subscription));
    expect(
      await handleSubscriptionChange(
        { readDevice: () => Promise.resolve(DEVICE), fetch: fetcher, apiBase: '/api/v1' },
        { newSubscription: null, resubscribe },
      ),
    ).toBe(true);
    expect(resubscribe).toHaveBeenCalledTimes(1);
    expect(
      await handleSubscriptionChange(
        { readDevice: () => Promise.resolve({}), fetch: fetcher, apiBase: '/api/v1' },
        { newSubscription: subscription, resubscribe },
      ),
    ).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('pushMessageOf (the page side)', () => {
  it('accepts only well-formed worker messages', () => {
    expect(pushMessageOf({ type: 'PUSH_RECEIVED', masjidId: MASJID })).toEqual({
      type: 'PUSH_RECEIVED',
      masjidId: MASJID,
    });
    expect(pushMessageOf({ type: 'PUSH_OPEN', url: 'https://evil.example/' })).toBeNull();
    expect(pushMessageOf({ type: 'PUSH_RECEIVED', masjidId: 'x' })).toBeNull();
    expect(pushMessageOf('PUSH_OPEN')).toBeNull();
  });
});
