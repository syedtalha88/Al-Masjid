import { EventEmitter } from 'node:events';

import { createLogger } from '@mc/api';
import { describe, expect, it, vi } from 'vitest';

import { bootEnv, exitOnUncaughtError, onShutdownSignal, type ProcessLike } from '../src/lifecycle.ts';

class ExitCalled extends Error {
  readonly code: number;

  constructor(code: number) {
    super(`exit(${String(code)})`);
    this.code = code;
  }
}

function fakeProcess(env: Record<string, string> = {}) {
  const emitter = new EventEmitter();
  const stderr: string[] = [];
  const exits: number[] = [];
  const proc: ProcessLike = {
    env,
    on: (event: string, listener: (error: unknown) => void) => emitter.on(event, listener),
    exit: (code: number): never => {
      exits.push(code);
      throw new ExitCalled(code);
    },
    stderr: { write: (chunk: string) => stderr.push(chunk) },
  };
  return { proc, emitter, stderr, exits };
}

const MIGRATE_ENV = {
  NODE_ENV: 'development',
  APP_ENV: 'local',
  MONGODB_DB_NAME: 'dev',
  MONGODB_URI_MIGRATOR: 'mongodb://mc_migrator:pw@localhost:27017/',
};

describe('bootEnv', () => {
  it('returns the parsed env when valid', () => {
    const { proc } = fakeProcess(MIGRATE_ENV);
    expect(bootEnv('migrate', proc).MONGODB_DB_NAME).toBe('dev');
  });

  it('prints name-only problems and exits 1 when invalid', () => {
    const { proc, stderr, exits } = fakeProcess({
      ...MIGRATE_ENV,
      MONGODB_URI_SYSTEM: 'mongodb://mc_system:TOPSECRET@x/',
    });
    expect(() => bootEnv('migrate', proc)).toThrow(ExitCalled);
    expect(exits).toEqual([1]);
    expect(stderr.join('')).toContain('MONGODB_URI_SYSTEM');
    expect(stderr.join('')).not.toContain('TOPSECRET');
  });
});

describe('onShutdownSignal', () => {
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  it('runs shutdown once on SIGTERM and exits 0', async () => {
    const { proc, emitter, exits } = fakeProcess();
    const shutdown = vi.fn(() => Promise.resolve());
    onShutdownSignal(shutdown, { ...proc, exit: (code: number): never => exits.push(code) as never });
    emitter.emit('SIGTERM');
    await flush();
    expect(shutdown).toHaveBeenCalledWith('SIGTERM');
    expect(exits).toEqual([0]);
  });

  it('exits 1 and reports when shutdown fails', async () => {
    const { proc, emitter, exits, stderr } = fakeProcess();
    onShutdownSignal(() => Promise.reject(new Error('redis quit failed')), {
      ...proc,
      exit: (code: number): never => exits.push(code) as never,
    });
    emitter.emit('SIGINT');
    await flush();
    expect(exits).toEqual([1]);
    expect(stderr.join('')).toContain('shutdown failed: redis quit failed');
  });

  it('a second signal during shutdown exits 1 immediately', async () => {
    const { proc, emitter, exits } = fakeProcess();
    let finish: () => void = () => undefined;
    const shutdown = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    onShutdownSignal(shutdown, { ...proc, exit: (code: number): never => exits.push(code) as never });
    emitter.emit('SIGTERM');
    emitter.emit('SIGINT');
    expect(exits).toEqual([1]);
    finish();
    await flush();
    expect(shutdown).toHaveBeenCalledTimes(1);
  });

  it('reports non-Error rejections too', async () => {
    const { proc, emitter, exits, stderr } = fakeProcess();
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- exercises the non-Error branch
    onShutdownSignal(() => Promise.reject('x'), {
      ...proc,
      exit: (code: number): never => exits.push(code) as never,
    });
    emitter.emit('SIGTERM');
    await flush();
    expect(stderr.join('')).toContain('shutdown failed: x');
  });
});

describe('exitOnUncaughtError (review of DECISIONS #232, AN1)', () => {
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const refused = () => Object.assign(new Error('OOM'), { command: { name: 'evalsha', args: ['AUTH-SECRET'] } });

  it('logs through the logger, sends what is queued, then exits 1 once', async () => {
    const { proc, emitter, exits, stderr } = fakeProcess();
    const chunks: string[] = [];
    const logger = createLogger({
      process: 'worker',
      level: 'info',
      release: 'test',
      destination: { write: (chunk: string) => chunks.push(chunk) },
    });
    const flush = vi.fn(() => Promise.resolve());
    exitOnUncaughtError(logger, { ...proc, exit: (code: number): never => exits.push(code) as never }, flush);
    emitter.emit('uncaughtException', refused());
    emitter.emit('uncaughtException', refused());
    await settle();
    expect(chunks).toHaveLength(2);
    expect(chunks.join('')).toContain('"message":"OOM"');
    expect(chunks.join('') + stderr.join('')).not.toContain('SECRET');
    expect(flush).toHaveBeenCalledTimes(1);
    expect(exits).toEqual([1]);
  });

  it('ends without error tracking too, and when sending fails', async () => {
    for (const flush of [undefined, () => Promise.reject(new Error('offline'))]) {
      const { proc, emitter, exits } = fakeProcess();
      exitOnUncaughtError(
        { fatal: vi.fn() },
        { ...proc, exit: (code: number): never => exits.push(code) as never },
        flush,
      );
      emitter.emit('uncaughtException', refused());
      await settle();
      expect(exits).toEqual([1]);
    }
  });

  it.each([undefined, 10_000])('does not wait longer than 3 s, or the given time, for the sending', (maxWaitMs) => {
    vi.useFakeTimers();
    const { proc, emitter, exits } = fakeProcess();
    exitOnUncaughtError(
      { fatal: vi.fn() },
      { ...proc, exit: (code: number): never => exits.push(code) as never },
      () => new Promise(() => undefined),
      maxWaitMs,
    );
    emitter.emit('uncaughtException', refused());
    vi.advanceTimersByTime((maxWaitMs ?? 3000) - 1);
    expect(exits).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(exits).toEqual([1]);
    vi.useRealTimers();
  });
});
