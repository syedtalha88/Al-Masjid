// @vitest-environment jsdom
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ANSWER_LIMIT_MS,
  type AskedPermission,
  askForNotifications,
  type PermissionPlace,
  permissionPlace,
  PermissionSteps,
  readyPushManager,
  watchAllowed,
} from '../src/permission/index.ts';
import { renderUi } from './render.tsx';

// DECISIONS #255: when the camera, the microphone or notifications are not allowed and the browser asks no more — the
// steps for this phone, a question that always ends, and going on once the person allowed it.

let permission: NotificationPermission = 'default';
const requestPermission = vi.fn<() => Promise<NotificationPermission>>();
let record: EventTarget & { state: PermissionState };

const phone = (userAgent: string, installed: boolean, maxTouchPoints = 5) => {
  vi.stubGlobal('matchMedia', () => ({ matches: installed }));
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: maxTouchPoints });
};

beforeEach(() => {
  permission = 'default';
  const state: PermissionState = 'denied';
  record = Object.assign(new EventTarget(), { state });
  requestPermission.mockReset();
  vi.stubGlobal(
    'Notification',
    Object.defineProperties(function Notification() {}, {
      permission: { get: () => permission },
      requestPermission: { value: requestPermission },
    }),
  );
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: { query: () => Promise.resolve(record) },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'permissions');
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(navigator, 'maxTouchPoints');
});

describe('permissionPlace', () => {
  it.each<[string, boolean, number, PermissionPlace]>([
    ['Mozilla/5.0 (Linux; Android 14)', false, 5, 'androidBrowser'],
    ['Mozilla/5.0 (Linux; Android 14)', true, 5, 'androidApp'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', false, 5, 'iosBrowser'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', true, 5, 'iosApp'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', false, 0, 'desktop'],
  ])('%s installed: %s', (userAgent, installed, touch, place) => {
    phone(userAgent, installed, touch);
    expect(permissionPlace()).toBe(place);
  });
});

describe('PermissionSteps', () => {
  it.each<[AskedPermission, PermissionPlace, RegExp, number]>([
    ['camera', 'androidBrowser', /Tap “Permissions”, then “Camera”/, 4],
    ['microphone', 'androidApp', /Tap “Microphone”, then localhost/, 4],
    ['notifications', 'androidApp', /tap “Apps”, then “Masjid”/, 3],
    ['camera', 'iosBrowser', /Website Settings/, 3],
    ['microphone', 'iosApp', /then “Safari”/, 3],
    ['notifications', 'iosApp', /tap “Notifications”, then “Masjid”/, 3],
    ['notifications', 'desktop', /Click the sign just before the web address/, 3],
  ])('%s on %s: its own steps, ending with coming back', async (what, place, text, count) => {
    await renderUi(<PermissionSteps what={what} app="Masjid" place={place} />, {
      namespaces: ['common', 'errors', 'permission'],
    });
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(count);
    expect(screen.getByText('Come back here.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('"Try again" asks once more', async () => {
    const onRetry = vi.fn();
    await renderUi(<PermissionSteps what="camera" app="Masjid" place="desktop" onRetry={onRetry} />, {
      namespaces: ['common', 'errors', 'permission'],
    });
    screen.getByRole('button', { name: 'Try again' }).click();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('askForNotifications', () => {
  it('an answer from a person is an answer; a refusal at once was never on the screen', async () => {
    vi.useFakeTimers();
    requestPermission.mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve('denied');
          }, 1500);
        }),
    );
    const answered = askForNotifications();
    await vi.advanceTimersByTimeAsync(1500);
    expect(await answered).toEqual({ permission: 'denied', unseen: false });

    requestPermission.mockResolvedValue('default');
    expect(await askForNotifications()).toEqual({ permission: 'default', unseen: true });
    requestPermission.mockResolvedValue('granted');
    expect(await askForNotifications()).toEqual({ permission: 'granted', unseen: false });
  });

  it('a question that is never answered ends by itself', async () => {
    vi.useFakeTimers();
    requestPermission.mockReturnValue(new Promise(() => undefined));
    const asked = askForNotifications();
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS);
    expect(await asked).toEqual({ permission: 'default', unseen: true });
  });
});

describe('watchAllowed', () => {
  const comeBack = () => document.dispatchEvent(new Event('visibilitychange'));

  it('calls back once when allowed, not before, and not after it was stopped', async () => {
    const allowed = vi.fn();
    watchAllowed('camera', allowed);
    comeBack();
    await Promise.resolve();
    expect(allowed).not.toHaveBeenCalled();
    record.state = 'granted';
    comeBack();
    comeBack();
    await waitFor(() => {
      expect(allowed).toHaveBeenCalledTimes(1);
    });
    const late = vi.fn();
    watchAllowed('camera', late)();
    comeBack();
    await Promise.resolve();
    expect(late).not.toHaveBeenCalled();
  });

  it('notices a late answer to the question without leaving the app', async () => {
    const allowed = vi.fn();
    watchAllowed('notifications', allowed);
    await Promise.resolve();
    await Promise.resolve();
    permission = 'granted';
    record.dispatchEvent(new Event('change'));
    await waitFor(() => {
      expect(allowed).toHaveBeenCalledTimes(1);
    });
  });

  it('a browser that cannot tell: nothing happens by itself', async () => {
    Object.defineProperty(navigator, 'permissions', {
      configurable: true,
      value: { query: () => Promise.reject(new TypeError('microphone')) },
    });
    const allowed = vi.fn();
    const stop = watchAllowed('microphone', allowed);
    comeBack();
    await Promise.resolve();
    await Promise.resolve();
    expect(allowed).not.toHaveBeenCalled();
    stop();
  });
});

describe('readyPushManager', () => {
  it('gives the push manager, or fails when no worker gets ready', async () => {
    const pushManager = {};
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager }) },
    });
    expect(await readyPushManager()).toBe(pushManager);

    vi.useFakeTimers();
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: new Promise(() => undefined) },
    });
    const failed = expect(readyPushManager()).rejects.toThrow('service worker not ready');
    await vi.advanceTimersByTimeAsync(10_000);
    await failed;
  });
});
