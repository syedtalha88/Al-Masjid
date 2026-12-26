import { APP_LOCALES, axeViolations, expect, seedOnboardedDevice, settle, test } from '@mc/config/playwright';
import { devices, type Page } from '@playwright/test';

import { ADMIN_URL, APP_URL } from '../../playwright.config.ts';
import { awaitFollowsSynced, followByCode, registerDevice, storedDevice } from '../support/device.ts';
import {
  awaitNewestJob,
  awaitPushes,
  capturedPushes,
  deliverPush,
  fakeSubscription,
  shownNotifications,
  stubPushManager,
  subscribeDevice,
  tapNotification,
} from '../support/push.ts';
import {
  CSRF,
  HOOKS,
  label,
  registerWithInvite,
  resetRateLimits,
  seedSuperAdminInvite,
  stepUp,
  virtualAuthenticator,
} from './helpers.ts';

// PHASE_04 T4.9 — push end to end, on the `push` project (full Chromium: the headless shell denies notifications).
// A Telugu sister turns notifications on in Settings → Notifications (the app's PushManager is stubbed with a fake FCM
// subscription — a headless browser cannot subscribe); a Hindi brother's phone subscribes through the API. The admin
// publishes a notifying notice → one notification job for everyone, 2 targeted, sent per language; the runtime-test
// worker captures each push (nothing leaves the machine); the sister's payload, delivered to her service worker through
// CDP, shows a Telugu notification that opens the notice. Journey 11 (F107): the Super Admin removes a post whose
// notification is still in her tray; a tap on it says that the post is gone. Both taps come while the app is starting (F124), and so does
// one on an alert in the admin app. Then the ★ kill switch: a notice published while paused waits,
// and goes out after Resume. Also: the soft-ask and Settings → Notifications in every language (axe + screenshots).
// Needs the runtime-test stack (E2E_TEST_HOOKS=1). Fake texts only.

const offset = (jamaatOffsetMin: number) => ({
  adhanMode: 'auto',
  adhanAdjustMin: 0,
  jamaatMode: 'offset',
  jamaatOffsetMin,
});
const TIMINGS = {
  prayers: { fajr: offset(20), dhuhr: offset(15), asr: offset(15), maghrib: offset(5), isha: offset(15) },
  jumuah: [{ seq: 1, jamaatTime: '13:30' }],
  notify: false,
};

/** The service worker's payload (`@mc/shared/contracts/push` pushPayloadSchema — its fields are asserted below). */
interface Payload {
  readonly v: number;
  readonly t: string;
  readonly b: string;
  readonly u: string;
  readonly tag: string;
  readonly l: string;
}
const payloadOf = (text: string | undefined): Payload => JSON.parse(text ?? 'null') as Payload; // a captured push

const screen = (page: Page) => page.locator('section[data-screen]:not([inert])');

test.describe('push end to end (T4.9)', () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');
  test.use({ appLocale: 'te' });

  test('Settings → on; a notice reaches both phones in their language; the SW shows it; the kill switch holds it', async ({
    page,
    browser,
    expectAxeClean,
    capture,
  }) => {
    test.setTimeout(300_000);
    await resetRateLimits(page.request);

    // The Super Admin (this test's page, on the admin origin) creates a live masjid and its admin.
    await virtualAuthenticator(page);
    const token = await seedSuperAdminInvite(page.request, 'Test Owner', 'en');
    await registerWithInvite(page, `${ADMIN_URL}/invite#${token}`, 'Test Owner', 'en');
    // The stack database outlives a run: a run that died while paused must not hold this one's notifications.
    await page.goto(`${ADMIN_URL}/super/settings`);
    const pauseSwitch = page.getByRole('switch', { name: /^Pause all notifications/ });
    await expect(pauseSwitch).toBeVisible();
    if (await pauseSwitch.isChecked()) {
      await pauseSwitch.click();
      await page
        .getByRole('dialog', { name: label('en', 'super', 'stepUp.title') })
        .getByRole('button', { name: label('en', 'super', 'stepUp.confirm') })
        .click();
      await expect(pauseSwitch).not.toBeChecked();
    }
    const created = await page.request.post(`${ADMIN_URL}/api/super/masjids`, {
      headers: CSRF,
      data: {
        name: `Test Masjid Push ${Date.now().toString(36)}`, // the stack database outlives a run
        area: 'Test Area',
        city: 'Hyderabad',
        state: 'Telangana',
        address: 'Test address 1',
        lat: 17.385,
        lng: 78.4867,
      },
    });
    expect(created.status()).toBe(201);
    const { id: masjidId, followCode } = (await created.json()) as { id: string; followCode: string };
    await stepUp(page); // adding an admin is ★
    const invited = await page.request.post(`${ADMIN_URL}/api/super/admins`, {
      headers: CSRF,
      data: { displayName: 'Test Imam', uiLocale: 'en', masjidId, role: 'owner' },
    });
    const { inviteUrl } = (await invited.json()) as { inviteUrl: string };

    const adminPhone = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
    const brotherPhone = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
    let paused = false;
    try {
      const admin = await adminPhone.newPage();
      await virtualAuthenticator(admin);
      await registerWithInvite(admin, inviteUrl, 'Test Imam', 'en');
      await admin.getByRole('checkbox', { name: 'I have read and I agree' }).check();
      await admin.getByRole('button', { name: 'Continue' }).click();
      await expect(admin.getByRole('button', { name: 'Notice', exact: true })).toBeVisible();
      const timings = await admin.request.put(`${ADMIN_URL}/api/admin/masjids/${masjidId}/timings`, {
        headers: { ...CSRF, 'If-Match': '"0"' },
        data: TIMINGS,
      });
      expect(timings.status()).toBe(200);
      expect(
        (await page.request.post(`${ADMIN_URL}/api/super/masjids/${masjidId}/activate`, { headers: CSRF })).status(),
      ).toBe(204);

      // The sister (app in Telugu) follows the masjid and turns notifications on in Settings → Notifications.
      const sister = fakeSubscription();
      const sisterContext = page.context();
      await sisterContext.grantPermissions(['notifications'], { origin: APP_URL });
      await stubPushManager(sisterContext, sister);
      const musalli = await sisterContext.newPage();
      await musalli.goto(APP_URL);
      await registerDevice(musalli, { locale: 'te', audiencePref: 'sisters' });
      await followByCode(musalli, APP_URL, [followCode]);
      await musalli.goto(`${APP_URL}/settings/notifications`);
      const status = screen(musalli).locator('#push-heading').locator('..');
      await expect(status).toContainText(label('te', 'settings', 'push.status.off'));
      // Subscribing waits for the service worker; on a first visit it may still be precaching the app shell.
      await musalli.evaluate(async () => {
        await navigator.serviceWorker.ready;
      });
      await screen(musalli)
        .getByRole('button', { name: label('te', 'settings', 'push.turnOn') })
        .click();
      await expect(status).toContainText(label('te', 'settings', 'push.status.on'));

      // The brother (Hindi) subscribes through the API. His phone is onboarded like the fixture's own context — without
      // the seed the app's first run writes its own device document over the stored credentials.
      await seedOnboardedDevice(brotherPhone, 'hi', 'brothers');
      const brotherPage = await brotherPhone.newPage();
      await brotherPage.goto(APP_URL);
      await registerDevice(brotherPage, { locale: 'hi', audiencePref: 'brothers' });
      await followByCode(brotherPage, APP_URL, [followCode]);
      const brother = fakeSubscription();
      await subscribeDevice(brotherPage, brother);
      await awaitFollowsSynced(musalli);
      await awaitFollowsSynced(brotherPage);

      // A notifying notice: one job for everyone, both phones targeted and sent; each push in its phone's language.
      const notice = await admin.request.post(`${ADMIN_URL}/api/admin/masjids/${masjidId}/items/announcement`, {
        headers: CSRF,
        data: {
          content: { kind: 'text', title: 'Test push title', body: 'Test push body', locale: 'en' },
          category: 'general',
          isImportant: false,
          notify: true,
        },
      });
      expect(notice.status()).toBe(201);
      const published = (await notice.json()) as {
        item: { id: string; publicId: string };
        notification: { queued: boolean; targeted: number } | null;
      };
      expect(published.notification).toMatchObject({ queued: true, targeted: 2 });
      const { publicId } = published.item;
      expect(await awaitNewestJob(admin.request, masjidId)).toMatchObject({
        audience: 'everyone',
        targeted: 2,
        sent: 2,
        failed: 0,
      });
      const [toSister] = await awaitPushes(page.request, sister.endpoint, 1);
      const [toBrother] = await awaitPushes(page.request, brother.endpoint, 1);
      const sisterPayload = payloadOf(toSister?.payload);
      const brotherPayload = payloadOf(toBrother?.payload);
      // Title = the masjid's name; body = the notice's title and text, as written (free text is not translated).
      const words = { t: expect.stringMatching(/^Test Masjid Push/), b: 'Test push title\nTest push body' };
      expect(sisterPayload).toMatchObject({ ...words, v: 1, l: 'te', u: `/items/${publicId}`, tag: publicId });
      expect(brotherPayload).toMatchObject({ ...words, v: 1, l: 'hi', u: `/items/${publicId}`, tag: publicId });
      expect(toSister).toMatchObject({ ttl: '86400', urgency: 'normal' }); // 01 §5.3 step 3
      expect(toSister?.topic).toBeUndefined(); // no item id for the push service (DECISIONS #142)

      // The push service hands the sister's push to her phone: her service worker shows it, in Telugu, and tells the open
      // app which masjid has news.
      await musalli.evaluate(() => {
        const messages: unknown[] = [];
        Object.assign(window, { e2eWorkerMessages: messages });
        navigator.serviceWorker.addEventListener('message', (event) => messages.push(event.data));
      });
      await deliverPush(musalli, toSister?.payload ?? '');
      await expect
        .poll(() => musalli.evaluate(() => Reflect.get(window, 'e2eWorkerMessages') as unknown))
        .toEqual([{ type: 'PUSH_RECEIVED', masjidId }]);
      const notifications = await shownNotifications(musalli);
      expect(notifications).toHaveLength(1);
      const [shown] = notifications;
      expect(shown).toMatchObject({
        title: sisterPayload.t,
        body: sisterPayload.b,
        tag: sisterPayload.tag,
        lang: 'te',
        dir: 'ltr',
      });
      expect(JSON.stringify(shown?.data)).toContain(`/items/${publicId}`);

      // A phone that comes back online gets all waiting pushes, one after the other: every one stays in the tray.
      const more = [1, 2, 3, 4].map((n) => `testPush000${String(n)}`);
      await deliverPush(musalli, ...more.map((tag) => JSON.stringify({ ...sisterPayload, tag, u: `/items/${tag}` })));
      expect((await shownNotifications(musalli)).map((entry) => entry.tag).sort()).toEqual([publicId, ...more].sort());

      // Journey 11 through the notification itself (F107). A tap opens the post while it is there …
      // The app is only just starting each time: the tap comes before there is a screen to take it (F124).
      const start = () => musalli.goto(APP_URL, { waitUntil: 'commit' });
      await start();
      await tapNotification(musalli, publicId);
      await expect(musalli).toHaveURL(new RegExp(`/items/${publicId}$`, 'u'));
      await expect(screen(musalli).getByText('Test push body')).toBeVisible();
      // … and after the Super Admin has removed it, one that is still in the tray opens the app and says it is gone:
      // the text of the post is nowhere any more.
      await deliverPush(musalli, toSister?.payload ?? '');
      await stepUp(page);
      const removed = await page.request.post(`${ADMIN_URL}/api/super/items/${published.item.id}/remove`, {
        headers: CSRF,
        data: { category: 'misleading' },
      });
      expect(removed.status()).toBe(200);
      await start();
      await tapNotification(musalli, publicId);
      await expect(musalli).toHaveURL(new RegExp(`/items/${publicId}$`, 'u'));
      await expect(screen(musalli).getByText(label('te', 'content', 'gone'))).toBeVisible({ timeout: 90_000 });
      await expect(screen(musalli)).not.toContainText('Test push body');
      expect((await shownNotifications(musalli)).map((entry) => entry.tag)).not.toContain(publicId);

      // The admin app has no such gap: a tapped alert loads it afresh at the alert's screen, also while it is starting.
      await adminPhone.grantPermissions(['notifications'], { origin: ADMIN_URL });
      await admin.goto(ADMIN_URL);
      await admin.evaluate(async () => {
        await navigator.serviceWorker.ready;
      });
      const alert = { v: 1, kind: 'alert', type: 'test', t: 'Test alert', b: 'Test alert body', u: '/posts', l: 'en' };
      await deliverPush(admin, JSON.stringify({ ...alert, m: masjidId, tag: 'test-alert' }));
      await admin.goto(ADMIN_URL, { waitUntil: 'commit' });
      await tapNotification(admin, 'test-alert');
      await expect(admin).toHaveURL(`${ADMIN_URL}/posts`);
      await expect(screen(admin).getByRole('heading', { name: label('en', 'admin', 'posts.title') })).toBeVisible();

      // ★ Kill switch (T4.7): paused, a notifying notice publishes but its notification waits.
      await page.goto(`${ADMIN_URL}/super/settings`);
      await page.getByRole('switch', { name: /^Pause all notifications/ }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Pause', exact: true }).click();
      paused = true; // before any assertion: the finally block must resume even when one fails
      const stepUpConfirm = page
        .getByRole('dialog', { name: label('en', 'super', 'stepUp.title') })
        .getByRole('button', { name: label('en', 'super', 'stepUp.confirm') });
      const pausedNote = page.getByRole('paragraph').filter({ hasText: 'Notifications paused' });
      // A step-up made moments ago (clearing a leftover pause above) is still fresh — then nothing is asked.
      await expect(stepUpConfirm.or(pausedNote)).toBeVisible();
      if (await stepUpConfirm.isVisible()) await stepUpConfirm.click();
      await expect(pausedNote).toBeVisible();
      const held = await admin.request.post(`${ADMIN_URL}/api/admin/masjids/${masjidId}/items/announcement`, {
        headers: CSRF,
        data: {
          content: { kind: 'text', title: 'Test held title', body: 'Test held body', locale: 'en' },
          category: 'general',
          isImportant: false,
          notify: true,
        },
      });
      expect(held.status()).toBe(201);
      await admin.goto(`${ADMIN_URL}/`);
      await expect(admin.getByText(label('en', 'admin', 'push.paused'))).toBeVisible();
      await page.waitForTimeout(5_000); // the worker had its chance to send
      expect(await capturedPushes(page.request, brother.endpoint)).toHaveLength(1);
      expect((await awaitNewestJob(admin.request, masjidId, 'pending')).sent).toBe(0);

      // The Super Admin's dashboard says so while paused (07 C1 — verifier gap, DECISIONS #143).
      await page.goto(`${ADMIN_URL}/super`);
      await expect(page.getByText(label('en', 'super', 'push.pausedBanner'))).toBeVisible();
      await page.waitForTimeout(400); // the screen settles before the shot
      await expectAxeClean();
      await capture('c1-push-paused');

      // Resume (no confirmation, the step-up is still fresh): the waiting notification goes out.
      await page.goto(`${ADMIN_URL}/super/settings`);
      await page.getByRole('switch', { name: /^Pause all notifications/ }).click();
      await expect(page.getByRole('paragraph').filter({ hasText: 'Notifications resumed' })).toBeVisible();
      paused = false;
      // A paused job looks at the switch again every minute (PAUSE_RECHECK_MS) — so allow a full recheck.
      const pushes = await awaitPushes(page.request, brother.endpoint, 2, 90_000);
      expect(pushes.at(-1)?.payload).toContain('Test held title');
      expect(await awaitNewestJob(admin.request, masjidId)).toMatchObject({ targeted: 2, sent: 2 });
    } finally {
      if (paused) {
        // Never leave the global switch on for the next spec.
        await page.request.post(`${ADMIN_URL}/api/super/settings/push-pause`, {
          headers: CSRF,
          data: { paused: false },
        });
      }
      await adminPhone.close();
      await brotherPhone.close();
    }
  });
});

for (const locale of APP_LOCALES) {
  test.describe(`notifications screens (${locale})`, () => {
    test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');
    test.use({ appLocale: locale });

    test('the soft-ask after the first follow, Settings → Notifications off and on: axe + screenshots', async ({
      page,
      context,
      expectAxeClean,
      capture,
    }) => {
      const t = (key: string) => label(locale, 'settings', key);
      await stubPushManager(context, fakeSubscription());
      await page.goto(APP_URL);
      await registerDevice(page, { locale });
      await followByCode(page, APP_URL, ['TESTA001']);

      // The soft-ask: once, a moment after the first follow, while the browser has not been asked. Not over the scanner:
      // it comes when that is closed (F122).
      const ask = page.getByRole('dialog', { name: t('push.askTitle') });
      await page.goto(`${APP_URL}/scan`);
      await expect(page.getByRole('heading', { name: label(locale, 'follow', 'scan.title') })).toBeVisible();
      await page.waitForTimeout(4_000); // longer than the moment it waits, and loading its code
      await expect(ask).toHaveCount(0);
      await capture('scan-without-push-ask');
      await page.getByRole('button', { name: label(locale, 'common', 'nav.close') }).click();
      await expect(ask).toBeVisible();
      await page.waitForTimeout(600); // the sheet's spring settles before the shot
      await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ur' ? 'rtl' : 'ltr');
      await expectAxeClean();
      await capture('push-ask');
      await ask.getByRole('button', { name: t('push.askLater') }).click();
      await expect(ask).toHaveCount(0);

      await page.goto(`${APP_URL}/settings/notifications`);
      const status = screen(page).locator('#push-heading').locator('..');
      await expect(status).toContainText(t('push.status.off'));
      await expectAxeClean();
      await capture('a15-notifications-off');

      // Turning on asks the browser (granted here) and stores the subscription at the server.
      await context.grantPermissions(['notifications'], { origin: APP_URL });
      const stored = page.waitForResponse(
        (response) => response.url().endsWith('/api/v1/devices/me/push') && response.request().method() === 'PUT',
      );
      await screen(page)
        .getByRole('button', { name: t('push.turnOn') })
        .click();
      expect((await stored).status()).toBe(204);
      await expect(status).toContainText(t('push.status.on'));
      await expect(screen(page).getByRole('switch')).not.toHaveCount(0); // a switch per followed masjid
      await expectAxeClean();
      await capture('a15-notifications-on');
    });

    test('blocked in the phone settings, and install-first on an iPhone browser tab: axe + screenshots', async ({
      browser,
    }) => {
      const shot = async (page: Page, name: string) => {
        await settle(page);
        expect(await axeViolations(page), `axe ${name}`).toEqual([]);
        const file = await page.screenshot({ path: test.info().outputPath(`screens/${locale}/${name}.png`) });
        await test.info().attach(`${locale}-${name}`, { body: file, contentType: 'image/png' });
      };
      const t = (key: string) => label(locale, 'settings', key);
      const phone = await browser.newContext({ ...devices['Pixel 7'], ignoreHTTPSErrors: true });
      const iphone = await browser.newContext({ ...devices['iPhone 14'], ignoreHTTPSErrors: true });
      try {
        for (const context of [phone, iphone]) {
          await seedOnboardedDevice(context, locale);
          await context.addInitScript((lang: string) => {
            localStorage.setItem('mc.locale', lang);
          }, locale);
        }
        // Android: the person answered "Block" — the screen shows how to allow it; the app never prompts again.
        await phone.addInitScript(() => {
          Object.defineProperty(Notification, 'permission', { get: () => 'denied' });
        });
        const blocked = await phone.newPage();
        await blocked.goto(`${APP_URL}/settings/notifications`);
        await expect(screen(blocked).locator('#push-heading').locator('..')).toContainText(t('push.status.blocked'));
        const steps = screen(blocked).locator('[data-permission-steps="notifications"]');
        await expect(steps).toContainText(label(locale, 'permission', 'title.notifications'));
        await expect(steps.getByRole('button', { name: label(locale, 'permission', 'again') })).toBeVisible();
        await expect(screen(blocked).getByRole('button', { name: t('push.turnOn') })).toHaveCount(0);
        await expect(blocked.locator('html')).toHaveAttribute('dir', locale === 'ur' ? 'rtl' : 'ltr');
        await shot(blocked, 'a15-notifications-blocked');

        // iPhone outside the Home Screen app: install first (with the install steps one tap away).
        const tab = await iphone.newPage();
        await tab.goto(`${APP_URL}/settings/notifications`);
        await expect(screen(tab).locator('#push-heading').locator('..')).toContainText(t('push.status.installFirst'));
        await expect(screen(tab).getByText(t('push.installFirstBody'))).toBeVisible();
        await shot(tab, 'a15-notifications-install-first');
      } finally {
        await phone.close();
        await iphone.close();
      }
    });
  });
}

const NATIVE = { en: 'English', hi: 'हिन्दी', ur: 'اردو', te: 'తెలుగు' } as const;

// F124: a notification is tapped while onboarding is still in front (the app's data was cleared, the notification stayed).
// The post opens when onboarding is over, once: a reload later starts where the person is.
test.describe('a notification tapped during onboarding (F124)', () => {
  test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');
  test.use({ appDevice: 'fresh' });

  test('opens its post after onboarding, and only once', async ({ page, context }) => {
    await context.grantPermissions(['notifications'], { origin: APP_URL });
    await page.goto(APP_URL);
    await expect(page.getByRole('button', { name: 'Get started' })).toBeVisible();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    const tag = 'seedA0000003';
    const m = '7f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
    const payload = { v: 1, t: 'Test Masjid', b: 'Test push body', u: `/items/${tag}`, m, cv: 1, tag, l: 'en' };
    await deliverPush(page, JSON.stringify(payload));
    await tapNotification(page, tag);
    const current = page.locator('[data-page][aria-hidden="false"]');
    const primary = current.locator('section').getByRole('button').last();
    await page.getByRole('button', { name: 'Get started' }).click();
    await page.locator('label').filter({ hasText: NATIVE.en }).click();
    await primary.click(); // → brother / sister
    await current.locator('label').first().click();
    const nav = page.getByRole('navigation');
    const post = new RegExp(`/items/${tag}$`, 'u');
    for (let step = 0; step < 7 && !(await nav.isVisible()); step += 1) {
      expect(new URL(page.url()).pathname).toBe('/'); // nothing opens behind onboarding
      await primary.click({ timeout: 3_000 }).catch(() => undefined); // the last page can go away under the click
      await page.waitForTimeout(400); // the pager moves on
    }
    await expect(page).toHaveURL(post);
    await expect(screen(page).locator('h1').first()).toBeVisible();

    // Used up: back on Home, a reload stays there.
    await page.goBack();
    await expect(page).toHaveURL(`${APP_URL}/`);
    await page.reload();
    await expect(nav).toBeVisible();
    await page.waitForTimeout(1_000);
    await expect(page).toHaveURL(`${APP_URL}/`);
  });
});

// Onboarding page 7 (07 A1 step 7, T4.2 — verifier gap, DECISIONS #143): shown after following through a link while the
// browser has not been asked; "Not now" records the answer, so the soft-ask never appears again.
for (const locale of APP_LOCALES) {
  test.describe(`onboarding page 7 (${locale})`, () => {
    test.skip(!HOOKS, 'needs the runtime-test stack: E2E_TEST_HOOKS=1 and `pnpm stack:up:test`');
    test.use({ appDevice: 'fresh' });

    test('after following by link: the notifications page, axe + screenshot; "Not now" is remembered', async ({
      page,
      expectAxeClean,
      capture,
    }) => {
      const current = page.locator('[data-page][aria-hidden="false"]');
      const primary = () => current.locator('section').getByRole('button').last();
      // Taps the current page's primary action and waits until the pager has moved on. Without the wait the next
      // lookup can grab the same button again (privacy "Continue" saves first, then advances): Playwright keeps a
      // resolved element while it stays attached, and the pager keeps every page mounted — the click then retries on
      // an off-screen page until the timeout (CI f2d31af).
      const tapPrimary = async () => {
        const from = await current.getAttribute('data-page');
        await primary().click();
        await expect(current).not.toHaveAttribute('data-page', from ?? '');
      };
      const title = label(locale, 'onboarding', 'notifications.title');
      await page.goto(`${APP_URL}/m/TESTA001`);
      await page.getByRole('button', { name: 'Get started' }).click();
      await page.locator('label').filter({ hasText: NATIVE[locale] }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await tapPrimary(); // → brother / sister
      await current.locator('label').first().click();
      await tapPrimary(); // → privacy
      for (let step = 0; step < 4; step += 1) {
        if (await current.getByRole('heading', { name: title }).isVisible()) break;
        await tapPrimary(); // privacy → Continue; install (when shown) → its last action
      }
      await expect(current.getByRole('heading', { name: title })).toBeVisible();
      await expect(current.getByText(label(locale, 'onboarding', 'notifications.body'))).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ur' ? 'rtl' : 'ltr');
      await page.waitForTimeout(400); // the page transition settles before the shot
      await expectAxeClean();
      await capture('a1-onboarding-notifications');

      await current.getByRole('button', { name: label(locale, 'common', 'ui.notNow') }).click();
      await expect(page.getByRole('navigation')).toBeVisible();
      await expect.poll(async () => typeof (await storedDevice(page))?.['pushAskedAt']).toBe('string');
      await expect(page.getByRole('dialog', { name: label(locale, 'settings', 'push.askTitle') })).toHaveCount(0);
    });
  });
}
