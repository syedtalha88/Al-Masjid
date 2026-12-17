// @vitest-environment jsdom
// Demo plan D5d (DECISIONS #199) — Google sign-in on the client: the start call names the purpose (and the invite),
// the page leaves for the URL the server gave, a refusal shows the translated message; the `?google=` outcome is read
// once, only from the known values, and removed from the address bar.
import { ProblemError } from '@mc/shared/http';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { authApi } from '../api/auth-api.ts';
import { takeGoogleOutcome, useGoogleSignIn } from '../hooks/use-google-sign-in.ts';

vi.mock('../api/auth-api.ts', () => ({ authApi: { googleStart: vi.fn() } }));
vi.mock('@mc/i18n/react', () => ({
  useTranslation: () => ({ t: (key: string) => `msg:${key}` }),
}));

const start = vi.mocked(authApi.googleStart);
const TOKEN = 'a'.repeat(43);

afterEach(() => {
  vi.resetAllMocks();
});

describe('takeGoogleOutcome', () => {
  it('reads a known outcome once and cleans the URL', () => {
    window.history.replaceState(null, '', '/?google=unknown&x=1#top');
    expect(takeGoogleOutcome()).toBe('unknown');
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe('/?x=1#top');
    expect(takeGoogleOutcome()).toBeNull();
  });
});

describe('useGoogleSignIn', () => {
  it('login: leaves for the consent URL', async () => {
    start.mockResolvedValue({ url: 'https://accounts.google.com/o/oauth2/v2/auth?x=1' });
    const go = vi.fn();
    const { result } = renderHook(() => useGoogleSignIn(undefined, go));
    await act(() => result.current.start());
    expect(start).toHaveBeenCalledWith('login', undefined);
    expect(go).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/v2/auth?x=1');
    expect(result.current.busy).toBe(true); // stays busy while the page leaves
  });

  it('invite: names the invite; a refusal is shown and nothing opens', async () => {
    start.mockRejectedValue(
      new ProblemError({ type: 'about:blank', title: 'x', status: 404, code: 'INVITE_INVALID' }, undefined),
    );
    const go = vi.fn();
    const { result } = renderHook(() => useGoogleSignIn(TOKEN, go));
    await act(() => result.current.start());
    expect(start).toHaveBeenCalledWith('invite', TOKEN);
    expect(go).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ busy: false, error: 'msg:INVITE_INVALID' });
  });
});
