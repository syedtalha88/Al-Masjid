// @vitest-environment jsdom
// A file of the app that got lost on the network must come back with a reload, on iPhones too (T9.3).
import { afterEach, describe, expect, it, vi } from 'vitest';

import { askAgainForLostModules } from '../src/lost-modules.ts';

const fetched = vi.fn<(url: string) => Promise<Response>>();

/** An element in `<head>` that failed to load. */
function lose(tag: 'link' | 'img', attributes: Record<string, string>) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.head.append(element);
  element.dispatchEvent(new Event('error')); // does not bubble, like the browser's own
}

afterEach(() => {
  document.head.replaceChildren();
  fetched.mockReset();
  vi.unstubAllGlobals();
});

describe('askAgainForLostModules', () => {
  it('asks once for a preloaded module that failed, and for nothing else', async () => {
    fetched.mockRejectedValue(new TypeError('still offline')); // must not end as an unhandled rejection
    vi.stubGlobal('fetch', fetched);
    askAgainForLostModules();

    lose('link', { rel: 'modulepreload', href: '/assets/Onboarding-x.js' });
    lose('link', { rel: 'preload', as: 'font', href: '/assets/font.woff2' });
    lose('link', { rel: 'stylesheet', href: '/assets/index.css' });
    lose('img', { src: '/photo.jpg' });
    await Promise.resolve();

    expect(fetched.mock.calls).toEqual([[new URL('/assets/Onboarding-x.js', location.href).href]]);
  });
});
