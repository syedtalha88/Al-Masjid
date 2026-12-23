import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// Review of DECISIONS #232, AP1: with a DSN set, Sentry's own handler for refused promises printed the raw error to
// stderr and kept the process alive. sentry.test.ts replaces the SDK, so only a real process shows it.

const FIXTURE = fileURLToPath(new URL('./fixtures/unhandled-rejection.ts', import.meta.url));

describe('a promise nobody caught, with the real Sentry SDK', () => {
  it('is logged scrubbed, reported once, and ends the process with 1', { timeout: 60_000 }, async () => {
    const never = ['test.person@example.org', 'REDIS-SECRET', 'STILL ALIVE'];
    const { code, stdout, stderr } = await new Promise<{ code: unknown; stdout: string; stderr: string }>((resolve) => {
      const args = ['--import', 'tsx', FIXTURE, ...never];
      execFile(process.execPath, args, (error, out, err) => {
        resolve({ code: error?.code ?? 0, stdout: out, stderr: err });
      });
    });
    expect(stderr).toBe('');
    for (const text of never) expect(stdout.includes(text), text).toBe(false);
    expect(stdout).toContain('uncaught error: the process ends');
    const events = stdout.split('\n').filter((line) => line.startsWith('SENTRY') && line.includes('"exception"'));
    expect(events).toHaveLength(1);
    expect(events[0]).toContain('refused for [email]');
    expect(code).toBe(1);
  });
});
