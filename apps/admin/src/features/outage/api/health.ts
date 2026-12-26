import { healthSchema } from '@mc/shared/contracts/health';

const HEALTH = '/api/admin/health';
/** The server's own checks end after 2 s (packages/api health.ts). */
const TIMEOUT_MS = 8_000;

/**
 * Asks the server whether its database answers. `/health` says it with 503, but with the same body as when all is well,
 * so the status is not looked at.
 *
 * @throws when there is no such answer (no network, the API itself is away): then nothing is known.
 */
export async function databaseDown(): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, TIMEOUT_MS);
  try {
    const response = await fetch(HEALTH, { cache: 'no-store', signal: controller.signal });
    return healthSchema.pick({ db: true }).parse(await response.json()).db === 'down';
  } finally {
    clearTimeout(timer);
  }
}
