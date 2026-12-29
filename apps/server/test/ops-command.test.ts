import { ADMIN_ALERT_TYPES } from '@mc/shared/contracts/push';
import { describe, expect, it } from 'vitest';

import {
  ALERT_EXIT,
  alertExit,
  type AlertRoutes,
  handOverAlert,
  parseOpsCommand,
  SERVER_ALERT_TYPES,
  ServerProblemError,
} from '../src/ops-command.ts';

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

  it('knows every alert a server with older scripts sends, and refuses what it does not know (F89)', () => {
    for (const type of ['server_disk', 'server_memory', 'server_service']) {
      expect(parseOpsCommand(['alert', type]), type).not.toBeNull();
    }
    expect(parseOpsCommand(['alert', 'server_from_a_later_release'])).toBeNull(); // exit 2: watch.sh goes on without it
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

describe('handOverAlert (T9.5, B14)', () => {
  const NOW = new Date('2026-12-23T18:05:30Z');
  const setup = (alive: () => Promise<boolean>, { sentry = true, enqueues = true } = {}) => {
    const keys: string[] = [];
    const groups: (readonly string[])[] = [];
    const routes: AlertRoutes = {
      workerAlive: alive,
      push: (key) => {
        keys.push(key);
        return Promise.resolve(enqueues);
      },
      report: sentry
        ? (_error, group) => {
            groups.push(group);
            return Promise.resolve();
          }
        : undefined,
    };
    return { keys, groups, run: (now = NOW) => handOverAlert('server_disk', routes, now) };
  };

  it('worker alive: the push is on its way, and Sentry hears of it', async () => {
    const { keys, groups, run } = setup(() => Promise.resolve(true));
    expect(await run()).toBe(ALERT_EXIT.handedOver);
    expect(keys).toEqual(['2026-12-23T18-05']);
    expect(groups).toEqual([['server', 'server_disk', '2026-12-23']]);
  });

  it('a dead worker sends no push: none is enqueued, and the host is told that only Sentry knows', async () => {
    const { keys, groups, run } = setup(() => Promise.resolve(false));
    expect(await run()).toBe(ALERT_EXIT.sentryOnly);
    expect(keys).toEqual([]);
    expect(groups).toHaveLength(1);
  });

  it('Redis away counts as a worker that cannot send; without Sentry nobody was told', async () => {
    const away = () => Promise.reject(new Error('redis'));
    expect(await setup(away).run()).toBe(ALERT_EXIT.sentryOnly);
    expect(await setup(away, { sentry: false }).run()).toBe(ALERT_EXIT.failed);
    expect(await setup(() => Promise.resolve(true), { enqueues: false }).run()).toBe(ALERT_EXIT.sentryOnly);
  });

  it('the next day is a new Sentry issue, so a problem that lasts is mailed again', async () => {
    const { groups, run } = setup(() => Promise.resolve(false));
    await run();
    await run(new Date('2026-12-24T18:05:30Z'));
    expect(groups[0]).not.toEqual(groups[1]);
  });
});
