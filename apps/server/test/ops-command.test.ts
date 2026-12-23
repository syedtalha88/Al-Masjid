import { ADMIN_ALERT_TYPES } from '@mc/shared/contracts/push';
import { describe, expect, it } from 'vitest';

import { ALERT_EXIT, alertExit, parseOpsCommand, SERVER_ALERT_TYPES, ServerProblemError } from '../src/ops-command.ts';

describe('ops.mjs arguments (T9.5)', () => {
  it('accepts the job check and the server alerts', () => {
    expect(parseOpsCommand(['jobs'])).toEqual({ kind: 'jobs' });
    for (const type of SERVER_ALERT_TYPES) {
      expect(parseOpsCommand(['alert', type])).toEqual({ kind: 'alert', type });
      expect(ADMIN_ALERT_TYPES).toContain(type);
    }
  });

  it('refuses everything else: no other alert can be raised from the host', () => {
    for (const args of [
      [],
      ['jobs', 'x'],
      ['alert'],
      ['alert', 'payment_active'],
      ['alert', 'server_disk', 'x'],
      ['x'],
    ]) {
      expect(parseOpsCommand(args), args.join(' ')).toBeNull();
    }
  });

  it('tells the host whether the push, only Sentry or nobody took the alert', () => {
    expect(alertExit(true, false)).toBe(0);
    expect(alertExit(true, true)).toBe(0);
    expect(alertExit(false, true)).toBe(ALERT_EXIT.sentryOnly);
    expect(alertExit(false, false)).toBe(1);
  });

  it('names only the kind of problem in the report', () => {
    expect(new ServerProblemError('server_disk')).toMatchObject({
      name: 'ServerProblemError',
      message: 'server watch: server_disk',
    });
  });
});
