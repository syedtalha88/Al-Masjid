// @vitest-environment jsdom
// Demo plan D5c (DECISIONS #199) — the e-mail step-up hook: "Send code" asks the server to mail a code and moves to the
// code step, a short code never reaches the server, a refusal becomes the translated message, and a correct code runs
// `onDone` (the server has rotated the session and opened the window).
import { ProblemError } from '@mc/shared/http';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { authApi } from '../api/auth-api.ts';
import { useEmailStepUp } from '../hooks/use-email-step-up.ts';

vi.mock('../api/auth-api.ts', () => ({ authApi: { stepUpEmailStart: vi.fn(), stepUpEmailVerify: vi.fn() } }));
vi.mock('@mc/i18n/react', () => ({
  useTranslation: () => ({ t: (key: string) => `msg:${key}` }),
}));

const start = vi.mocked(authApi.stepUpEmailStart);
const verify = vi.mocked(authApi.stepUpEmailVerify);
const problem = (status: number, code: string) =>
  new ProblemError({ type: 'about:blank', title: code, status, code }, undefined);

afterEach(() => {
  vi.resetAllMocks();
});

describe('useEmailStepUp', () => {
  it('sends, then confirms with 6 digits; refusals are shown; success runs onDone', async () => {
    const done = vi.fn();
    const { result } = renderHook(() => useEmailStepUp(done));
    expect(result.current.step).toBe('send');

    start.mockRejectedValueOnce(problem(429, 'RATE_LIMITED'));
    await act(() => result.current.send());
    expect(result.current).toMatchObject({ step: 'send', error: 'msg:RATE_LIMITED' });

    start.mockResolvedValue(undefined);
    await act(() => result.current.send());
    expect(result.current).toMatchObject({ step: 'code', error: null });

    act(() => {
      result.current.setCode('12 34');
    });
    expect(result.current.code).toBe('1234');
    await act(() => result.current.verify());
    expect(verify).not.toHaveBeenCalled();
    expect(result.current.error).toBe('msg:login.codeInvalid');

    act(() => {
      result.current.setCode('123456');
    });
    verify.mockRejectedValueOnce(problem(400, 'CODE_INVALID'));
    await act(() => result.current.verify());
    expect(result.current.error).toBe('msg:CODE_INVALID');
    expect(done).not.toHaveBeenCalled();

    verify.mockResolvedValueOnce(undefined);
    await act(() => result.current.verify());
    expect(verify).toHaveBeenLastCalledWith('123456');
    expect(done).toHaveBeenCalledOnce();
  });
});
