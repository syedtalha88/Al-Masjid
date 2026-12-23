import { Writable } from 'node:stream';

import type { Clock } from '@mc/shared/clock';
import type { Redis } from 'ioredis';
import { type Logger, pino } from 'pino';

import { memoryChallengeStore } from '../src/auth/challenges.ts';
import { createLogger } from '../src/logger.ts';
import type { AdminPasskeyDeps } from '../src/routes/admin-passkeys.ts';

/** A logger that captures JSON lines in memory for assertions. */
export function captureLogger(): { logger: Logger; lines: () => Record<string, unknown>[] } {
  const chunks: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      chunks.push(chunk.toString('utf8'));
      callback();
    },
  });
  // The logger the processes use, so a test also sees what it leaves out (04 §10).
  const logger = createLogger({ process: 'test', level: 'debug', release: 'test', destination });
  return {
    logger,
    lines: () =>
      chunks
        .join('')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>), // pino writes JSON lines
  };
}

/** Every key that matches: one SCAN call only looks at a part of the keys, and this PC's Redis can hold thousands. */
export async function scanAll(redis: Redis, match: string): Promise<string[]> {
  const found = new Set<string>();
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', match, 'COUNT', 1000);
    for (const key of keys) found.add(key);
    cursor = next;
  } while (cursor !== '0');
  return [...found];
}

export const silentLogger = (): Logger => pino({ level: 'silent' });

/** The passkey routes' dependencies for tests: RP = the test admin origin, in-memory challenges on the test clock. */
export function passkeyDeps(origin: string, clock: Clock, logger: Logger = silentLogger()): AdminPasskeyTestDeps {
  return {
    rp: { id: new URL(origin).hostname, name: 'Test Admin App', origin },
    challenges: memoryChallengeStore(clock),
    logger,
  };
}
export type AdminPasskeyTestDeps = Pick<AdminPasskeyDeps, 'rp' | 'challenges' | 'logger'>;
