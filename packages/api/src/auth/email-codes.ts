// One-time e-mail sign-in codes (demo plan D5, DECISIONS #199): 6 digits, 10 minutes, at most 5 wrong tries, used
// once. Redis keys live under the api-admin ACL prefix `chal:` (no server ACL change); the binding (address hash,
// session) is hashed into the key and the code is stored only as a peppered hash. A new code for the same binding
// replaces the open one.
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

import type { Clock } from '@mc/shared/clock';
import type { Redis } from 'ioredis';

import { hashToken } from '../crypto/field.ts';

export type EmailCodePurpose = 'login' | 'add_email' | 'step_up' | 'invite' | 'register';
export const EMAIL_CODE_TTL_SEC = 600;
export const EMAIL_CODE_MAX_TRIES = 5;
export const EMAIL_CODE_PATTERN = /^\d{6}$/;

/** What a correct code carries back (who it was sent to). */
export interface EmailCodeClaim {
  /** Admin id (hex) the code was sent for. */
  readonly adminId: string;
  /** Extra binding data the issuer stored (e.g. the new address's encrypted value for `add_email`). */
  readonly data?: string;
}

export interface EmailCodeStore {
  /** Creates a code for (purpose, binding), replacing an open one; returns the plain code (to mail, never to log). */
  issue(purpose: EmailCodePurpose, binding: string, claim: EmailCodeClaim): Promise<string>;
  /**
   * Checks a code: a correct one is consumed and returns its claim; a wrong one counts a try (the 5th removes the
   * code). Unknown, expired, used and wrong codes all return `undefined`.
   */
  take(purpose: EmailCodePurpose, binding: string, code: string): Promise<EmailCodeClaim | undefined>;
}

const keyOf = (purpose: EmailCodePurpose, binding: string) =>
  `chal:email:${purpose}:${createHash('sha256').update(binding).digest('base64url')}`;
const newCode = () => randomInt(0, 1_000_000).toString().padStart(6, '0');
const codeHash = (code: string, binding: string, pepper: Buffer) =>
  hashToken(`email-code:${binding}:${code}`, pepper).toString('base64url');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Atomic check (one round trip): every attempt counts a try BEFORE the comparison, so parallel guesses cannot exceed
 * the limit; the try that reaches the limit removes the code; a correct code is deleted and its claim returned.
 * KEYS[1] = code key, ARGV[1] = hash of the offered code, ARGV[2] = max tries. Missing key → nil (never recreated).
 */
const TAKE_SCRIPT = `
local h = redis.call('HGET', KEYS[1], 'h')
if not h then return nil end
local t = redis.call('HINCRBY', KEYS[1], 't', 1)
if h ~= ARGV[1] or t > tonumber(ARGV[2]) then
  if t >= tonumber(ARGV[2]) then redis.call('DEL', KEYS[1]) end
  return nil
end
local a = redis.call('HGET', KEYS[1], 'a')
local d = redis.call('HGET', KEYS[1], 'd')
redis.call('DEL', KEYS[1])
return {a, d}
`;

/** Redis code store (api-admin). */
export function redisEmailCodeStore(redis: Redis, pepper: Buffer): EmailCodeStore {
  return {
    async issue(purpose, binding, claim) {
      const code = newCode();
      const key = keyOf(purpose, binding);
      await redis
        .multi()
        .del(key)
        .hset(key, {
          h: codeHash(code, binding, pepper),
          a: claim.adminId,
          ...(claim.data === undefined ? {} : { d: claim.data }),
          t: '0',
        })
        .expire(key, EMAIL_CODE_TTL_SEC)
        .exec();
      return code;
    },
    async take(purpose, binding, code) {
      if (!EMAIL_CODE_PATTERN.test(code)) return undefined;
      const reply: unknown = await redis.eval(
        TAKE_SCRIPT,
        1,
        keyOf(purpose, binding),
        codeHash(code, binding, pepper),
        String(EMAIL_CODE_MAX_TRIES),
      );
      if (!Array.isArray(reply) || typeof reply[0] !== 'string') return undefined;
      const data: unknown = reply[1];
      return typeof data === 'string' ? { adminId: reply[0], data } : { adminId: reply[0] };
    },
  };
}

/** In-memory code store for tests (same rules, clock-controlled expiry); `last` exposes the last plain code. */
export function memoryEmailCodeStore(
  clock: Clock,
  pepper: Buffer,
): EmailCodeStore & { readonly last: () => string | undefined } {
  const entries = new Map<string, { h: string; claim: EmailCodeClaim; tries: number; expiresAt: number }>();
  let lastCode: string | undefined;
  return {
    last: () => lastCode,
    issue(purpose, binding, claim) {
      const code = newCode();
      lastCode = code;
      entries.set(keyOf(purpose, binding), {
        h: codeHash(code, binding, pepper),
        claim,
        tries: 0,
        expiresAt: clock.now().getTime() + EMAIL_CODE_TTL_SEC * 1000,
      });
      return Promise.resolve(code);
    },
    take(purpose, binding, code) {
      const key = keyOf(purpose, binding);
      const entry = entries.get(key);
      if (!entry || entry.expiresAt <= clock.now().getTime() || !EMAIL_CODE_PATTERN.test(code)) {
        return Promise.resolve(undefined);
      }
      entry.tries += 1;
      if (!same(entry.h, codeHash(code, binding, pepper)) || entry.tries > EMAIL_CODE_MAX_TRIES) {
        if (entry.tries >= EMAIL_CODE_MAX_TRIES) entries.delete(key);
        return Promise.resolve(undefined);
      }
      entries.delete(key);
      return Promise.resolve(entry.claim);
    },
  };
}
