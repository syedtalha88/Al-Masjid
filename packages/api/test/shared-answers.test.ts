import { describe, expect, it, vi } from 'vitest';

import { sharedAnswers } from '../src/http/shared-answers.ts';

// DECISIONS #234 (T9.2): one build per answer while a masjid's followers all open the app.
const setup = (options: { holdMs?: number; max?: number } = {}) => {
  let time = 0;
  const share = sharedAnswers<string>({ ...options, now: () => time });
  return { share, wait: (ms: number) => (time += ms) };
};

describe('sharedAnswers', () => {
  it('builds once for everyone who asks while it is being built', async () => {
    const { share, wait } = setup();
    let finish: (value: string) => void = () => undefined;
    const build = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)));
    const first = share('m|7', build);
    wait(4999);
    const second = share('m|7', build);
    finish('answer');
    expect(await Promise.all([first, second])).toEqual(['answer', 'answer']);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it('does not wait for a build that hangs: after 5 s the next request starts its own', async () => {
    const { share, wait } = setup();
    void share('m|7', () => new Promise<string>(() => undefined));
    wait(5000);
    expect(await share('m|7', () => Promise.resolve('answer'))).toBe('answer');
  });

  it('hands a finished answer out for one second, then builds again', async () => {
    const { share, wait } = setup();
    const build = vi.fn(() => Promise.resolve('answer'));
    await share('m|7', build);
    wait(999);
    await share('m|7', build);
    expect(build).toHaveBeenCalledTimes(1);
    wait(1);
    await share('m|7', build);
    expect(build).toHaveBeenCalledTimes(2);
  });

  it('never answers one key with another: a new version is a new build', async () => {
    const { share } = setup();
    expect(await share('m|7', () => Promise.resolve('before'))).toBe('before');
    expect(await share('m|8', () => Promise.resolve('after'))).toBe('after');
  });

  it('a failed build fails for those who waited and is forgotten', async () => {
    const { share } = setup();
    const failing = vi.fn(() => Promise.reject(new Error('database down')));
    const waiting = [share('m|7', failing), share('m|7', failing)];
    await expect(waiting[0]).rejects.toThrow('database down');
    await expect(waiting[1]).rejects.toThrow('database down');
    expect(failing).toHaveBeenCalledTimes(1);
    expect(await share('m|7', () => Promise.resolve('back'))).toBe('back');
  });

  it('keeps a bounded number of answers and drops the oldest first', async () => {
    const { share } = setup({ max: 2 });
    const build = vi.fn(() => Promise.resolve('answer'));
    for (const key of ['a', 'b', 'c', 'c', 'b']) await share(key, build);
    expect(build).toHaveBeenCalledTimes(3);
    await share('a', build);
    expect(build).toHaveBeenCalledTimes(4);
  });

  it('a late failure does not remove a newer build of the same key', async () => {
    const { share } = setup({ max: 1 });
    let fail: (error: Error) => void = () => undefined;
    const old = share('a', () => new Promise<string>((_, reject) => (fail = reject)));
    await share('b', () => Promise.resolve('b')); // pushes the first out
    const newer = vi.fn(() => Promise.resolve('newer'));
    await share('a', newer);
    fail(new Error('late'));
    await expect(old).rejects.toThrow('late');
    expect(await share('a', newer)).toBe('newer');
    expect(newer).toHaveBeenCalledTimes(1);
  });
});
