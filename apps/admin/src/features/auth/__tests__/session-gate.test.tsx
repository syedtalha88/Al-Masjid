// @vitest-environment jsdom
// T9.3: the login screen appears once, with all its buttons (they used to arrive later and push the page up), and a flow
// whose code did not arrive says so instead of leaving a blank page. Review of T9.3 (DECISIONS #236): coming back from the
// mail app keeps the code step, and the token of an invite link leaves the address bar before any code is loaded.
import type { AdminMe } from '@mc/shared/contracts';
import { NetworkError, ProblemError } from '@mc/shared/http';
import { QueryCache, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { authApi } from '../api/auth-api.ts';
import { SessionGate } from '../components/SessionGate.tsx';
import { endSession, handleSessionError, takeSessionEnded, useSignedInAdmin } from '../hooks/use-session.ts';

vi.mock('../api/auth-api.ts', () => ({
  authApi: { me: vi.fn(), methods: vi.fn(), emailStart: vi.fn(), emailVerify: vi.fn() },
}));
vi.mock('../components/RegisterFlow.tsx', () => {
  throw new Error('the file did not arrive');
});
/** Whether the code of the invite flow arrives, and the address bar at the moment it was asked for. */
const invite = vi.hoisted(() => ({ arrives: true, addressWhenAsked: [] as string[] }));
vi.mock('../components/InviteFlow.tsx', () => ({
  get InviteFlow() {
    invite.addressWhenAsked.push(window.location.href);
    if (!invite.arrives) throw new Error('the file did not arrive');
    return ({ token }: { token: string | null }) => <p>invite {token ?? 'without a token'}</p>;
  },
}));
vi.mock('@mc/ui/observability', () => ({ reportError: vi.fn() }));
vi.mock('@mc/i18n/react', () => ({
  useTranslation: () => ({ t: (key: string) => `msg:${key}` }),
  useLocale: () => ({ locale: 'en', setLocale: vi.fn() }),
}));

const signedOut = () =>
  new ProblemError({ type: 'about:blank', title: 'x', status: 401, code: 'SESSION_REQUIRED' }, undefined);

const ME: AdminMe = {
  admin: { id: 'a1', displayName: 'Test Admin', role: 'masjid_admin', uiLocale: 'en' },
  masjids: [{ id: 'm1', name: 'Test Masjid Alpha', role: 'owner' }],
  undertakingRequired: false,
  readOnly: false,
};
const BOTH = { email: true, google: true };

/** A client that behaves like the app's (app/providers.tsx): asks again on focus, a 401 ends the session. */
const appClient = () => {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error) => {
        handleSessionError(client, error);
      },
    }),
    defaultOptions: { queries: { staleTime: 60_000, retry: false, refetchOnWindowFocus: true } },
  });
  return client;
};

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));
/** The admin looks at the mail app and comes back. */
const comeBack = async () => {
  act(() => {
    window.dispatchEvent(new Event('visibilitychange'));
  });
  await settle();
};
/** The phone loses the network and finds it again. */
const reconnect = async () => {
  act(() => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  });
  await settle();
};

const open = (path = '/', app: ReactNode = 'the app') => {
  window.history.replaceState(null, '', path);
  const client = appClient();
  render(
    <QueryClientProvider client={client}>
      <SessionGate>{app}</SessionGate>
    </QueryClientProvider>,
  );
  return client;
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  takeSessionEnded();
  invite.arrives = true;
  invite.addressWhenAsked = [];
});

describe('SessionGate', () => {
  it('shows the login screen only when it knows which buttons belong on it', async () => {
    vi.mocked(authApi.me).mockRejectedValue(signedOut());
    let answer: (methods: { email: boolean; google: boolean }) => void = () => undefined;
    vi.mocked(authApi.methods).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    open();
    await vi.waitFor(() => {
      expect(authApi.me).toHaveBeenCalled();
      expect(authApi.methods).toHaveBeenCalled(); // together, not one after the other
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText('msg:login.button')).toBeNull();
    answer({ email: true, google: true });
    await screen.findByText('msg:login.button');
    expect(screen.getByText('msg:login.withEmail')).toBeTruthy();
    expect(screen.getByText('msg:login.withGoogle')).toBeTruthy();
  });

  it('shows the team’s number as a WhatsApp link, and only the sentence while there is none (F78)', async () => {
    vi.mocked(authApi.me).mockRejectedValue(signedOut());
    vi.mocked(authApi.methods).mockResolvedValue({ ...BOTH, supportWhatsapp: '+919876500001' });
    open();
    const link = await screen.findByRole('link', { name: /msg:login\.trouble.*\+91 98765 00001/u });
    expect(link.getAttribute('href')).toBe('https://wa.me/919876500001');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    cleanup();
    vi.mocked(authApi.methods).mockResolvedValue(BOTH);
    open();
    expect(await screen.findByText('msg:login.trouble')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('makes no link of something that is no number', async () => {
    vi.mocked(authApi.me).mockRejectedValue(signedOut());
    vi.mocked(authApi.methods).mockResolvedValue({ ...BOTH, supportWhatsapp: 'javascript:alert(1)' });
    open();
    await screen.findByText('msg:login.button');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('offers the screen lock alone when the question about the other ways fails', async () => {
    vi.mocked(authApi.me).mockRejectedValue(signedOut());
    vi.mocked(authApi.methods).mockRejectedValue(new Error('no answer'));
    open();
    await screen.findByText('msg:login.button');
    expect(screen.queryByText('msg:login.withEmail')).toBeNull();
  });

  it('says so when the code of a flow does not arrive', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    open('/register');
    await screen.findByText('msg:appError.title');
    expect(screen.getByText('msg:appError.retry')).toBeTruthy();
    quiet.mockRestore();
  });

  describe('the e-mail code step, while the admin fetches the code from the mail app', () => {
    const atCodeStep = async () => {
      vi.mocked(authApi.me).mockRejectedValue(signedOut());
      vi.mocked(authApi.methods).mockResolvedValue(BOTH);
      vi.mocked(authApi.emailStart).mockResolvedValue(undefined);
      open();
      fireEvent.click(await screen.findByText('msg:login.withEmail'));
      fireEvent.change(await screen.findByLabelText('msg:login.emailLabel'), { target: { value: 'imam@example.com' } });
      fireEvent.click(screen.getByText('msg:login.sendCode'));
      await screen.findByLabelText('msg:login.codeLabel');
    };

    it.each([
      ['back from another app', comeBack],
      ['the network was away', reconnect],
    ])('stays: %s', async (_name, event) => {
      await atCodeStep();
      // The next answers never come: a screen that waits for them would show the start page or a skeleton.
      vi.mocked(authApi.me).mockReturnValue(new Promise(() => undefined));
      vi.mocked(authApi.methods).mockReturnValue(new Promise(() => undefined));
      await event();
      expect(screen.getByLabelText('msg:login.codeLabel')).toBeTruthy();
    });

    it('stays when the network is bad at that moment', async () => {
      await atCodeStep();
      vi.mocked(authApi.me).mockRejectedValue(new NetworkError('failed'));
      await comeBack();
      await reconnect();
      expect(screen.getByLabelText('msg:login.codeLabel')).toBeTruthy();
      expect(screen.queryByText('msg:appError.title')).toBeNull();
    });

    it('the right code still opens the app', async () => {
      await atCodeStep();
      await comeBack();
      vi.mocked(authApi.emailVerify).mockResolvedValue(undefined);
      vi.mocked(authApi.me).mockResolvedValue(ME);
      fireEvent.change(screen.getByLabelText('msg:login.codeLabel'), { target: { value: '123456' } });
      fireEvent.click(screen.getByText('msg:login.logInWithCode'));
      await screen.findByText('the app');
    });
  });

  it('keeps the login screen while it asks once more for the other ways in', async () => {
    vi.mocked(authApi.me).mockRejectedValue(signedOut());
    vi.mocked(authApi.methods).mockRejectedValueOnce(new Error('no answer'));
    open();
    const button = await screen.findByText('msg:login.button');
    let answer: (methods: typeof BOTH) => void = () => undefined;
    vi.mocked(authApi.methods).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await comeBack();
    expect(authApi.methods).toHaveBeenCalledTimes(2);
    expect(screen.getByText('msg:login.button')).toBe(button); // the same one, never away
    answer(BOTH);
    await screen.findByText('msg:login.withEmail');
  });

  it('checks the session of a signed-in admin when the app comes back, and shows Login once when it ended', async () => {
    vi.mocked(authApi.me).mockResolvedValue(ME);
    vi.mocked(authApi.methods).mockResolvedValue(BOTH);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      open();
      await screen.findByText('the app');
      vi.setSystemTime(Date.now() + 6 * 60_000); // older than five minutes: ask again
      vi.mocked(authApi.me).mockRejectedValue(signedOut());
      await comeBack();
      await screen.findByText('msg:login.sessionEnded');
      await settle();
      const asked = vi.mocked(authApi.me).mock.calls.length;
      expect(asked).toBeLessThanOrEqual(3);
      await comeBack();
      expect(authApi.me).toHaveBeenCalledTimes(asked);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a session check that fails because of the network leaves a signed-in admin in the app', async () => {
    vi.mocked(authApi.me).mockResolvedValue(ME);
    vi.mocked(authApi.methods).mockResolvedValue(BOTH);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      open();
      await screen.findByText('the app');
      vi.setSystemTime(Date.now() + 6 * 60_000);
      vi.mocked(authApi.me).mockRejectedValue(new NetworkError('failed'));
      await comeBack();
      expect(vi.mocked(authApi.me).mock.calls.length).toBeGreaterThan(1);
      await act(() => new Promise((resolve) => setTimeout(resolve, 3500))); // two more tries, 1 s and 2 s apart
      expect(authApi.me).toHaveBeenCalledTimes(4);
      expect(screen.getByText('the app')).toBeTruthy(); // a half-written post stays
    } finally {
      vi.useRealTimers();
    }
  });

  // Review of round D (M1): on a phone that two admins share, the next one must never see the one before.
  describe('after a session ended, the next admin', () => {
    const B: AdminMe = {
      ...ME,
      admin: { ...ME.admin, id: 'a2', displayName: 'Second Admin' },
      masjids: [{ id: 'm2', name: 'Test Masjid Beta', role: 'owner' }],
    };
    const posts = vi.fn<() => Promise<string>>();
    /** A screen of the app: the admin's name, something loaded, something typed. */
    function App() {
      const me = useSignedInAdmin();
      const list = useQuery({ queryKey: ['masjid', 'posts'], queryFn: posts });
      return (
        <>
          <p>{me.admin.displayName}</p>
          <p>{list.data ?? 'loading'}</p>
          <input aria-label="draft" />
        </>
      );
    }
    const firstAdminAtWork = async () => {
      vi.mocked(authApi.me).mockResolvedValue(ME);
      vi.mocked(authApi.methods).mockResolvedValue(BOTH);
      vi.mocked(authApi.emailStart).mockResolvedValue(undefined);
      vi.mocked(authApi.emailVerify).mockResolvedValue(undefined);
      posts.mockResolvedValue('posts of the first admin');
      const client = open('/', <App />);
      await screen.findByText('posts of the first admin');
      fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'half a post' } });
      return client;
    };
    const secondAdminLogsIn = async () => {
      fireEvent.click(await screen.findByText('msg:login.withEmail'));
      fireEvent.change(await screen.findByLabelText('msg:login.emailLabel'), { target: { value: 'b@example.com' } });
      fireEvent.click(screen.getByText('msg:login.sendCode'));
      fireEvent.change(await screen.findByLabelText('msg:login.codeLabel'), { target: { value: '123456' } });
      fireEvent.click(screen.getByText('msg:login.logInWithCode'));
    };
    const expectNothingOfTheFirst = () => {
      expect(screen.queryByText('Test Admin')).toBeNull();
      expect(screen.queryByText('posts of the first admin')).toBeNull();
      expect(screen.queryByDisplayValue('half a post')).toBeNull();
    };

    it.each([
      [
        'the session check says so',
        async () => {
          vi.setSystemTime(Date.now() + 6 * 60_000);
          await comeBack();
        },
      ],
      [
        'another request says so',
        async (client: QueryClient) => {
          posts.mockRejectedValue(signedOut());
          await act(() => client.refetchQueries({ queryKey: ['masjid', 'posts'] }));
        },
      ],
      [
        'the admin logs out',
        async (client: QueryClient) => {
          await act(() => endSession(client));
        },
      ],
    ])(
      'sees nothing of the one before, also on a bad network: %s',
      async (_name, end) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
          const client = await firstAdminAtWork();
          vi.mocked(authApi.me).mockRejectedValue(signedOut());
          await end(client);
          await screen.findByText('msg:login.button');
          expect(
            JSON.stringify(
              client
                .getQueryCache()
                .getAll()
                .map((query) => query.state.data ?? null),
            ),
          ).not.toMatch(/Test Admin|Test Masjid Alpha|first admin/);
          // The second admin is logged in, but the question "who am I" gets no answer.
          vi.mocked(authApi.me).mockRejectedValue(new NetworkError('failed'));
          posts.mockReturnValue(new Promise(() => undefined));
          await secondAdminLogsIn();
          await screen.findByText('msg:appError.title', undefined, { timeout: 5000 });
          expectNothingOfTheFirst();
          vi.mocked(authApi.me).mockResolvedValue(B);
          fireEvent.click(screen.getByText('msg:appError.retry'));
          await screen.findByText('Second Admin');
          expectNothingOfTheFirst();
          expect(screen.getByText('loading')).toBeTruthy();
        } finally {
          vi.useRealTimers();
        }
      },
      15_000,
    );

    it('sees nothing of the one before when the login was in another tab', async () => {
      const client = await firstAdminAtWork();
      vi.mocked(authApi.me).mockResolvedValue(B); // the cookie is shared: the next check answers for the new admin
      posts.mockReturnValue(new Promise(() => undefined));
      await act(() => client.refetchQueries({ queryKey: ['auth', 'me'] }));
      await screen.findByText('Second Admin');
      expectNothingOfTheFirst();
      expect(screen.getByText('loading')).toBeTruthy();
    });

    it('a screen lock that was not accepted is not the end of the session: the draft stays', async () => {
      const client = await firstAdminAtWork();
      const refused = new ProblemError(
        { type: 'about:blank', title: 'x', status: 401, code: 'PASSKEY_FAILED' },
        undefined,
      );
      act(() => {
        handleSessionError(client, refused);
      });
      await settle();
      expect(screen.getByDisplayValue('half a post')).toBeTruthy();
      expect(takeSessionEnded()).toBe(false);
    });
  });

  describe('an invite link', () => {
    const TOKEN = 'a'.repeat(43);

    it('leaves the address bar before the code of the flow is asked for', async () => {
      open(`/invite#${TOKEN}`);
      await screen.findByText(`invite ${TOKEN}`);
      expect(invite.addressWhenAsked[0]).not.toContain(TOKEN);
      expect(window.location.href).not.toContain(TOKEN);
      expect(window.location.pathname).toBe('/invite');
    });

    it('survives lost code: out of the address bar, and "Try again" loads the flow with it', async () => {
      const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      invite.arrives = false;
      open(`/invite#${TOKEN}`);
      await screen.findByText('msg:appError.title');
      expect(window.location.href).not.toContain(TOKEN);
      invite.arrives = true;
      fireEvent.click(screen.getByText('msg:appError.retry'));
      await screen.findByText(`invite ${TOKEN}`);
      quiet.mockRestore();
    });

    it('that is no valid token opens the flow without one', async () => {
      open('/invite#nonsense');
      await screen.findByText('invite without a token');
      expect(window.location.hash).toBe('');
    });
  });
});
