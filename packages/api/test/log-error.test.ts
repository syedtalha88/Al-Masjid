// Review of DECISIONS #232, AN1 — the shared logger is safe by itself: whatever a library hangs on its error stays out of the log,
// however the error is handed over. The errors have the shape of the real libraries (ioredis, mongodb, nodemailer, web-push).
import { describe, expect, it } from 'vitest';

import { loggedError, safeErrorText, withoutRawErrors } from '../src/log-error.ts';
import { captureLogger } from './helpers.ts';

const make = (name: string, message: string, extra: Record<string, unknown> = {}): Error =>
  Object.assign(new Error(message), { name, ...extra });

const redis = () =>
  make('ReplyError', 'OOM command not allowed when used memory > maxmemory', {
    command: { name: 'evalsha', args: ['{"endpoint":"EP-SECRET","keys":{"p256dh":"PK-SECRET","auth":"AU-SECRET"}}'] },
  });
const FAKE_PUSH = `https://fcm.googleapis.com/fcm/send/cSECRET012345678901:APA91b${'S'.repeat(60)}`;
const LIBRARIES: readonly (readonly [string, () => Error, RegExp])[] = [
  ['ioredis: the refused command', redis, /OOM command not allowed/],
  [
    'ioredis: an unknown command',
    () => make('ReplyError', "ERR unknown command 'X', with args beginning with: 'AU-SECRET' 'x'"),
    /unknown command/,
  ],
  [
    'mongodb: a refused document',
    () =>
      make('MongoServerError', 'Document failed validation', {
        code: 121,
        codeName: 'DocumentValidationFailure',
        errInfo: { details: { consideredValue: 'PHONE-SECRET' } },
      }),
    /DocumentValidationFailure/,
  ],
  [
    'mongodb: a duplicate key',
    () =>
      make(
        'MongoServerError',
        `E11000 duplicate key error collection: mc.x index: endpoint_1 dup key: { endpoint: "SECRET" }`,
        {
          code: 11000,
          keyValue: { endpoint: 'EP-SECRET' },
        },
      ),
    /endpoint_1/,
  ],
  [
    'mongodb: a value quoted in another message',
    () => make('MongoServerError', 'Cannot create field \'b\' in element {a: "SECRET"}', { code: 28 }),
    /Cannot create field/,
  ],
  [
    'nodemailer: the recipients',
    () =>
      make('Error', "Can't send mail - all recipients were rejected: 550 <secret.person@example.test> unknown", {
        code: 'EENVELOPE',
        rejected: ['secret.person@example.test'],
        response: '550 secret.person@example.test',
      }),
    /EENVELOPE/,
  ],
  [
    'web-push: the subscription',
    () =>
      make('WebPushError', `Received unexpected response code from ${FAKE_PUSH}`, {
        statusCode: 410,
        endpoint: FAKE_PUSH,
        body: 'SECRET',
      }),
    /"status":410/,
  ],
  [
    'JSON.parse: a piece of the text',
    () => {
      try {
        JSON.parse('{"auth":"AU-SECRET"');
      } catch (error) {
        if (error instanceof Error) return error;
      }
      throw new Error('it parsed');
    },
    /JSON/,
  ],
];

describe('the logger and errors', () => {
  it.each(LIBRARIES)('%s', (_name, build, kept) => {
    const { logger, lines } = captureLogger();
    const error = build();
    logger.error({ err: error }, 'one');
    logger.error(error);
    logger.error(error, 'with a message');
    logger.error({ err: error });
    logger.error({ error, list: [{ inner: error }] }, 'other keys');
    logger.error('as a value %o', error);
    logger.child({ err: error }).error('bound');
    logger.error({ err: new Error('outer', { cause: error }) }, 'cause');
    logger.error({ err: new AggregateError([error], 'several') }, 'several');
    logger.error({ err: { name: error.name, message: error.message } }, 'a plain copy');
    const text = JSON.stringify(lines()).replaceAll('\\"', '"');
    expect(lines()).toHaveLength(10);
    expect(text).not.toMatch(/SECRET|secret/);
    expect(text).toMatch(kept);
  });

  it('keeps what helps to find the fault: name, message, code and where it happened', () => {
    const { logger, lines } = captureLogger();
    logger.error({ err: redis(), type: 'login_ended' }, 'alert not enqueued');
    expect(lines()[0]).toMatchObject({
      msg: 'alert not enqueued',
      type: 'login_ended',
      err: {
        name: 'ReplyError',
        message: 'OOM command not allowed when used memory > maxmemory',
        stack: expect.stringMatching(/^\s+at .*log-error\.test\.ts/) as string,
      },
    });
  });

  it('an error alone still gives the line its message', () => {
    const { logger, lines } = captureLogger();
    logger.warn(new Error('it broke'));
    logger.warn({ err: new Error('it broke too') });
    logger.info('no error %s', 'here');
    expect(lines().map((line) => line['msg'])).toEqual(['it broke', 'it broke too', 'no error here']);
  });
});

describe('loggedError', () => {
  it('takes anything that was thrown', () => {
    expect(loggedError('call +91 98765 43210')).toBe('call [phone]');
    expect(loggedError(undefined)).toBe('undefined');
    expect(loggedError(null)).toBe('object');
    expect(loggedError(42)).toBe('number');
    expect(loggedError({})).toEqual({ name: 'Error' });
    const throwing = Object.defineProperty({}, 'message', {
      get: () => {
        throw new Error('no');
      },
    });
    expect(loggedError(throwing)).toEqual({ name: 'Error' });
  });

  it('reads the fields only in their expected form', () => {
    expect(
      loggedError({ name: 'a name with SECRET', code: 'also a SECRET', status: 'SECRET', syscall: 'connect' }),
    ).toEqual({
      name: 'Error',
      syscall: 'connect',
    });
  });

  it('a message that looks like a stack line is not taken for one', () => {
    const error = new Error('first\n    at SECRET');
    expect(JSON.stringify((loggedError(error) as { stack?: string }).stack)).not.toContain('SECRET');
    expect(loggedError({ message: 'x', stack: 'x' })).toEqual({ name: 'Error', message: 'x' });
  });

  it('stops at a chain without an end', () => {
    const error: Error & { cause?: unknown } = new Error('loop');
    error.cause = error;
    expect(JSON.stringify(loggedError(error)).match(/"loop"/g)).toHaveLength(4);
    expect(loggedError({ errors: ['text', { name: 'A' }] })).toEqual({ name: 'Error', errors: [{ name: 'A' }] });
  });
});

describe('safeErrorText', () => {
  it('cuts URLs to the host, removes UPI IDs, and is bounded', () => {
    expect(safeErrorText('POST https://push.example.test/w/abc?token=1 failed')).toBe(
      'POST https://push.example.test/[path] failed',
    );
    expect(safeErrorText('bad id test.masjid@okfake here')).toBe('bad id [address] here');
    expect(safeErrorText('x '.repeat(1000))).toHaveLength(500);
  });
});

describe('withoutRawErrors', () => {
  it('leaves everything but errors as it is, and does not walk for ever', () => {
    const date = new Date(0);
    expect(withoutRawErrors({ a: 1, date, list: ['x', null] })).toEqual({ a: 1, date, list: ['x', null] });
    const deep = { a: { b: { c: { d: { e: 1 } } } } };
    expect(withoutRawErrors(deep)).toEqual(deep);
  });
});
