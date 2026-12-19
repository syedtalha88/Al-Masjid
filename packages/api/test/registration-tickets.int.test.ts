// Demo plan D5e (DECISIONS #199 / #201) — self-registration tickets: the Redis store against a real Redis keeps only a
// hash of the ticket under `chal:reg:` with the 30-minute TTL, refuses malformed tickets without a lookup, and a closed
// ticket is gone; the in-memory store used by route tests expires on the clock and refuses the same malformed tickets.
import { createHash } from 'node:crypto';

import { ManualClock } from '@mc/shared/clock';
import { describe, expect, it } from 'vitest';

import {
  memoryRegistrationTicketStore,
  redisRegistrationTicketStore,
  REGISTRATION_TICKET_TTL_SEC,
} from '../src/auth/registration-tickets.ts';
import { useTestRedis } from '../src/testing/vitest.ts';

const testRedis = useTestRedis(import.meta.url);
const keyOf = (ticket: string) => `chal:reg:${createHash('sha256').update(ticket).digest('base64url')}`;
/** Well-formed (43 base64url characters) but never issued. */
const UNKNOWN = 'A'.repeat(43);
const MALFORMED = ['', 'short', `${'A'.repeat(42)}!`, 'A'.repeat(44)];

describe('redisRegistrationTicketStore', () => {
  it('opens a ticket: only its hash is a key, the value is the encrypted address, with the TTL', async () => {
    const { redis } = testRedis();
    const store = redisRegistrationTicketStore(redis);
    const ticket = await store.open('enc-address-1');
    expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await redis.get(keyOf(ticket))).toBe('enc-address-1');
    expect(await redis.exists(`chal:reg:${ticket}`)).toBe(0);
    expect(await redis.ttl(keyOf(ticket))).toBeGreaterThan(REGISTRATION_TICKET_TTL_SEC - 5);
    expect(await store.read(ticket)).toBe('enc-address-1');
  });

  it('an unknown or malformed ticket reads as nothing', async () => {
    const store = redisRegistrationTicketStore(testRedis().redis);
    expect(await store.read(UNKNOWN)).toBeUndefined();
    for (const ticket of MALFORMED) expect(await store.read(ticket)).toBeUndefined();
  });

  it('close ends the ticket; closing a malformed one touches nothing', async () => {
    const { redis } = testRedis();
    const store = redisRegistrationTicketStore(redis);
    const ticket = await store.open('enc-address-2');
    for (const bad of MALFORMED) await store.close(bad);
    expect(await store.read(ticket)).toBe('enc-address-2');
    await store.close(ticket);
    expect(await store.read(ticket)).toBeUndefined();
    expect(await redis.exists(keyOf(ticket))).toBe(0);
  });
});

describe('memoryRegistrationTicketStore', () => {
  it('a ticket works until its 30 minutes are over, and ends when closed', async () => {
    const clock = new ManualClock(new Date('2026-12-19T06:00:00Z'));
    const store = memoryRegistrationTicketStore(clock);
    const first = await store.open('enc-1');
    clock.advance(REGISTRATION_TICKET_TTL_SEC * 1000 - 1);
    expect(await store.read(first)).toBe('enc-1');
    clock.advance(1);
    expect(await store.read(first)).toBeUndefined();

    const second = await store.open('enc-2');
    await store.close(second);
    expect(await store.read(second)).toBeUndefined();
  });

  it('refuses unknown and malformed tickets', async () => {
    const store = memoryRegistrationTicketStore(new ManualClock(new Date('2026-12-19T06:00:00Z')));
    expect(await store.read(UNKNOWN)).toBeUndefined();
    for (const ticket of MALFORMED) expect(await store.read(ticket)).toBeUndefined();
  });
});
