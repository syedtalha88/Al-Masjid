// Masjid self-registration tickets (demo plan D5e, DECISIONS #199 / #201): after an applicant proved an address (e-mail
// code or Google), this browser holds a random ticket in the Strict `__Host-mc_reg` cookie for 30 minutes; the ticket
// maps (Redis `chal:reg:<sha256(ticket)>`, the api-admin ACL prefix) to the address, encrypted. The form submit uses it
// once. No account, role or session exists for an applicant.
import { createHash, randomBytes } from 'node:crypto';

import type { Clock } from '@mc/shared/clock';
import type { Redis } from 'ioredis';

/** How long a proved address may be used for the form. */
export const REGISTRATION_TICKET_TTL_SEC = 30 * 60;

export interface RegistrationTicketStore {
  /** Stores the encrypted address; returns the ticket (to the cookie only, never logged). */
  open(emailEnc: string): Promise<string>;
  /** The encrypted address of a live ticket, or `undefined`. */
  read(ticket: string): Promise<string | undefined>;
  /** Ends a ticket (after a stored request). */
  close(ticket: string): Promise<void>;
}

const TICKET_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const keyOf = (ticket: string) => `chal:reg:${createHash('sha256').update(ticket).digest('base64url')}`;
const newTicket = () => randomBytes(32).toString('base64url');

/** The Redis store (api-admin). */
export function redisRegistrationTicketStore(redis: Redis): RegistrationTicketStore {
  return {
    async open(emailEnc) {
      const ticket = newTicket();
      await redis.set(keyOf(ticket), emailEnc, 'EX', REGISTRATION_TICKET_TTL_SEC);
      return ticket;
    },
    async read(ticket) {
      if (!TICKET_PATTERN.test(ticket)) return undefined;
      return (await redis.get(keyOf(ticket))) ?? undefined;
    },
    async close(ticket) {
      if (TICKET_PATTERN.test(ticket)) await redis.del(keyOf(ticket));
    },
  };
}

/** In-memory store for tests (clock-controlled expiry). */
export function memoryRegistrationTicketStore(clock: Clock): RegistrationTicketStore {
  const entries = new Map<string, { emailEnc: string; expiresAt: number }>();
  return {
    open(emailEnc) {
      const ticket = newTicket();
      entries.set(keyOf(ticket), { emailEnc, expiresAt: clock.now().getTime() + REGISTRATION_TICKET_TTL_SEC * 1000 });
      return Promise.resolve(ticket);
    },
    read(ticket) {
      const entry = TICKET_PATTERN.test(ticket) ? entries.get(keyOf(ticket)) : undefined;
      return Promise.resolve(entry && entry.expiresAt > clock.now().getTime() ? entry.emailEnc : undefined);
    },
    close(ticket) {
      entries.delete(keyOf(ticket));
      return Promise.resolve();
    },
  };
}
