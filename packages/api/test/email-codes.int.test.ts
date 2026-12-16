// Demo plan D5a (DECISIONS #199) — the Redis e-mail code store against a real Redis: a code works once, carries its
// claim back, expires (TTL), is replaced by a new one, dies after 5 wrong tries even when they arrive in parallel (the
// Lua check counts first), never recreates a missing key, and stores only a hash under `chal:email:`.
import { createHash, randomBytes } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  EMAIL_CODE_MAX_TRIES,
  EMAIL_CODE_TTL_SEC,
  type EmailCodeStore,
  redisEmailCodeStore,
} from '../src/auth/email-codes.ts';
import { useTestRedis } from '../src/testing/vitest.ts';

const testRedis = useTestRedis(import.meta.url);
const pepper = randomBytes(32);
const store = (): EmailCodeStore => redisEmailCodeStore(testRedis().redis, pepper);
const other = (code: string) => (code === '000000' ? '111111' : '000000');
const keyOf = (purpose: string, binding: string) =>
  `chal:email:${purpose}:${createHash('sha256').update(binding).digest('base64url')}`;
const exists = async (purpose: string, binding: string) =>
  (await testRedis().redis.exists(keyOf(purpose, binding))) === 1;

describe('redisEmailCodeStore', () => {
  it('a code works once and returns its claim; only a hash is stored, with the TTL', async () => {
    const code = await store().issue('login', 'binding-1', { adminId: 'a1', data: 'enc' });
    expect(code).toMatch(/^\d{6}$/);
    const key = keyOf('login', 'binding-1');
    expect(await exists('login', 'binding-1')).toBe(true);
    expect(await testRedis().redis.ttl(key)).toBeGreaterThan(EMAIL_CODE_TTL_SEC - 5);
    expect(JSON.stringify(await testRedis().redis.hgetall(key))).not.toContain(code);
    expect(await store().take('login', 'binding-1', code)).toEqual({ adminId: 'a1', data: 'enc' });
    expect(await store().take('login', 'binding-1', code)).toBeUndefined();
    expect(await exists('login', 'binding-1')).toBe(false);
  });

  it('is bound to purpose and binding; a new code replaces the open one', async () => {
    const first = await store().issue('login', 'binding-2', { adminId: 'a2' });
    expect(await store().take('step_up', 'binding-2', first)).toBeUndefined();
    expect(await store().take('login', 'binding-x', first)).toBeUndefined();
    const second = await store().issue('login', 'binding-2', { adminId: 'a2' });
    if (first !== second) expect(await store().take('login', 'binding-2', first)).toBeUndefined();
    expect(await store().take('login', 'binding-2', second)).toEqual({ adminId: 'a2' });
  });

  it(`${String(EMAIL_CODE_MAX_TRIES)} wrong tries end it — also when 20 arrive at once`, async () => {
    const code = await store().issue('login', 'binding-3', { adminId: 'a3' });
    for (let i = 0; i < EMAIL_CODE_MAX_TRIES - 1; i += 1)
      expect(await store().take('login', 'binding-3', other(code))).toBeUndefined();
    expect(await store().take('login', 'binding-3', code)).toEqual({ adminId: 'a3' }); // the 5th try may be right

    const again = await store().issue('login', 'binding-4', { adminId: 'a4' });
    const results = await Promise.all([
      ...Array.from({ length: 20 }, () => store().take('login', 'binding-4', other(again))),
    ]);
    expect(results.every((r) => r === undefined)).toBe(true);
    expect(await store().take('login', 'binding-4', again)).toBeUndefined();
    expect(await exists('login', 'binding-4')).toBe(false);
  });

  it('a missing key is never recreated; malformed codes are refused without touching Redis', async () => {
    expect(await store().take('login', 'nothing-here', '123456')).toBeUndefined();
    expect(await store().take('login', 'nothing-here', 'abc')).toBeUndefined();
    expect(await exists('login', 'nothing-here')).toBe(false);
  });
});
