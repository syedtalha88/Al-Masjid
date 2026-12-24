import { afterEach, describe, expect, it, vi } from 'vitest';

import { authApi } from '../api/auth-api.ts';

// Review of round E, L3: a step-up renews the session cookie, and the server ends the old session at once. A `/auth/me`
// that was under way then got a 401 and the app showed the login screen to a signed-in admin.
const ME = {
  admin: {
    id: '11111111-1111-4111-8111-111111111111',
    displayName: 'Test Admin',
    role: 'masjid_admin',
    uiLocale: 'en',
  },
  masjids: [],
  undertakingRequired: false,
  readOnly: false,
};
const signedOut = () =>
  new Response(JSON.stringify({ type: 'about:blank', title: 'x', status: 401, code: 'SESSION_REQUIRED' }), {
    status: 401,
    headers: { 'Content-Type': 'application/problem+json' },
  });
const signedIn = () => Response.json(ME);

/** Every request waits until the test answers it. */
function server() {
  const open: { path: string; answer: (response: Response) => void }[] = [];
  vi.stubGlobal('fetch', (input: string) => new Promise<Response>((answer) => open.push({ path: input, answer })));
  return {
    next: async (path: string) => {
      await vi.waitFor(() => {
        expect(open.map((request) => request.path)).toContain(path);
      });
      return (
        open.splice(
          open.findIndex((request) => request.path === path),
          1,
        )[0]?.answer ?? expect.fail(path)
      );
    },
    waiting: () => open.length,
  };
}
const ASK = '/api/admin/auth/me';
const VERIFY = '/api/admin/auth/step-up/verify';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /auth/me during a step-up', () => {
  it('a 401 before the step-up has its answer: waits for it, then asks again with the new cookie', async () => {
    const { next, waiting } = server();
    const me = authApi.me();
    const first = await next(ASK);
    const stepUp = authApi.stepUpVerify({});
    const verified = await next(VERIFY);
    first(signedOut());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(waiting()).toBe(0); // no second question before the new cookie is there
    verified(new Response(null, { status: 204 }));
    await stepUp;
    (await next(ASK))(signedIn());
    expect((await me).admin.displayName).toBe('Test Admin');
  });

  it('a 401 after the step-up ended (asked before it): asks again; the e-mail step-up counts too', async () => {
    const { next } = server();
    const me = authApi.me();
    const first = await next(ASK);
    const stepUp = authApi.stepUpEmailVerify('123456');
    (await next('/api/admin/auth/step-up/email/verify'))(new Response(null, { status: 204 }));
    await stepUp;
    first(signedOut());
    (await next(ASK))(signedIn());
    expect((await me).admin.displayName).toBe('Test Admin');
  });

  it('a refused step-up and a second 401: signed out, asked only once more', async () => {
    const { next, waiting } = server();
    const me = authApi.me();
    const outcome = expect(me).rejects.toMatchObject({ status: 401 });
    const first = await next(ASK);
    const stepUp = expect(authApi.stepUpVerify({})).rejects.toMatchObject({ status: 401 });
    const verified = await next(VERIFY);
    first(signedOut());
    verified(signedOut());
    await stepUp;
    (await next(ASK))(signedOut());
    await outcome;
    expect(waiting()).toBe(0);
  });

  it('without a step-up a 401 is the answer', async () => {
    const { next, waiting } = server();
    const outcome = expect(authApi.me()).rejects.toMatchObject({ status: 401 });
    (await next(ASK))(signedOut());
    await outcome;
    expect(waiting()).toBe(0);
  });
});
