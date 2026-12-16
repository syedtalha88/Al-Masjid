// @vitest-environment jsdom
// Demo plan D5a (DECISIONS #199) — the e-mail login hook: a bad address or code never reaches the server, the address
// is normalized, the code field keeps 6 digits only, a server refusal becomes the translated message, and a correct
// code runs `onDone` (the session cookie is set by the server).
import { ProblemError } from '@mc/shared/http';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { authApi } from '../api/auth-api.ts';
import { useEmailLogin } from '../hooks/use-email-login.ts';

vi.mock('../api/auth-api.ts', () => ({ authApi: { emailStart: vi.fn(), emailVerify: vi.fn() } }));
vi.mock('@mc/i18n/react', () => ({
  useTranslation: () => ({ t: (key: string) => `msg:${key}` }),
}));

const start = vi.mocked(authApi.emailStart);
const verify = vi.mocked(authApi.emailVerify);
const problem = (status: number, code: string) =>
  new ProblemError({ type: 'about:blank', title: code, status, code }, undefined);

afterEach(() => {
  vi.resetAllMocks();
});

describe('useEmailLogin', () => {
  it('checks the address first, sends the normalized one, then logs in with 6 digits', async () => {
    const done = vi.fn(() => Promise.resolve());
    const { result } = renderHook(() => useEmailLogin(done));

    act(() => {
      result.current.setEmail('not an address');
    });
    await act(() => result.current.send());
    expect(start).not.toHaveBeenCalled();
    expect(result.current.error).toBe('msg:login.emailInvalid');

    start.mockResolvedValue(undefined);
    act(() => {
      result.current.setEmail('  Imam@Example.com ');
    });
    await act(() => result.current.send());
    expect(start).toHaveBeenCalledWith('imam@example.com');
    expect(result.current).toMatchObject({ step: 'code', sentTo: 'imam@example.com', error: null });

    act(() => {
      result.current.setCode('12a3-45678');
    });
    expect(result.current.code).toBe('123456');
    act(() => {
      result.current.setCode('123');
    });
    await act(() => result.current.verify());
    expect(verify).not.toHaveBeenCalled();
    expect(result.current.error).toBe('msg:login.codeInvalid');

    verify.mockRejectedValueOnce(problem(400, 'CODE_INVALID'));
    act(() => {
      result.current.setCode('654321');
    });
    await act(() => result.current.verify());
    expect(result.current.error).toBe('msg:CODE_INVALID');
    expect(done).not.toHaveBeenCalled();

    verify.mockResolvedValueOnce(undefined);
    await act(() => result.current.verify());
    expect(verify).toHaveBeenLastCalledWith('imam@example.com', '654321');
    expect(done).toHaveBeenCalledOnce();
  });

  it('re-sends to the same address and can start over', async () => {
    start.mockResolvedValue(undefined);
    const { result } = renderHook(() => useEmailLogin(() => Promise.resolve()));
    act(() => {
      result.current.setEmail('imam@example.com');
    });
    await act(() => result.current.send());
    await act(() => result.current.send());
    expect(start).toHaveBeenCalledTimes(2);
    act(() => {
      result.current.restart();
    });
    expect(result.current).toMatchObject({ step: 'email', code: '', error: null });
  });
});
