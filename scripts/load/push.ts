// The push side of the load tests (PHASE_09 T9.2): publishes as a masjid admin through the real API, follows the outbox
// job in MongoDB, and compares what the stand-in push service counted with who should have got the notification.
import { readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request } from 'node:https';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { parseId } from '@mc/db';
import type { TestDatabase } from '@mc/db/testing';

import type { LoadTargets } from './seed.ts';

/** Our own stand-in (load/stack/docker-compose.load.yml). It listens on this machine only, so it has no TLS. */
const CONTROL = { host: '127.0.0.1', port: 9475 };

/**
 * One question to the stand-in.
 *
 * @returns the body.
 * @throws when it can't be reached or does not answer 2xx.
 */
const control = (method: 'GET' | 'POST', path: string) =>
  new Promise<string>((resolve, reject) => {
    httpRequest({ ...CONTROL, method, path }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => (text += chunk));
      response.on('error', reject);
      response.on('end', () => {
        const status = response.statusCode ?? 0;
        if (status >= 200 && status < 300) resolve(text);
        else reject(new Error(`push stand-in: ${method} ${path} answered ${String(status)}`));
      });
    })
      .on('error', reject)
      .end();
  });

/** What load/stack/push-service.mjs answers. */
interface PushCounts {
  readonly requests: number;
  readonly gone: number;
  readonly phones: Readonly<Record<string, number>>;
  readonly perSecond: Readonly<Record<string, number>>;
}

const pushCounts = async () => JSON.parse(await control('GET', '/counts')) as PushCounts; // our own stand-in

/** Forgets what the push service counted and sets how long it takes to answer. */
export async function resetPushes(delay: { readonly min: number; readonly max: number }): Promise<void> {
  await control('POST', `/reset?min=${String(delay.min)}&max=${String(delay.max)}`);
}

/**
 * Publishes a notice with "Notify followers" for the big masjid `n` (0 is the first).
 *
 * @returns the item's id.
 * @throws unless the API answers 201.
 */
export async function publishTo(dir: string, n: number): Promise<string> {
  const { admins } = JSON.parse(readFileSync(join(dir, 'data', 'targets.json'), 'utf8')) as LoadTargets; // seed.ts wrote it
  const admin = admins[n];
  if (!admin?.big) throw new Error(`there is no big masjid ${String(n)} — start the stack with more (--big)`);
  const body = JSON.stringify({
    content: { kind: 'text', title: 'Test load notice', body: 'Sample text for a load test.', locale: 'en' },
    category: 'general',
    isImportant: false,
    notify: true,
  });
  const answer = await new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = request(
      {
        // The address, not the name: this PC's DNS does not always answer `*.localhost`.
        host: '127.0.0.1',
        port: 8443,
        servername: 'admin.localhost',
        rejectUnauthorized: false, // the local stack's own CA
        method: 'POST',
        path: `/api/admin/masjids/${admin.masjidId}/items/announcement`,
        headers: {
          Host: 'admin.localhost:8443',
          'CF-Connecting-IP': '198.19.255.1',
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          Cookie: `__Host-mc_sess=${admin.session}`,
          Origin: 'https://admin.localhost:8443',
          'X-MC-CSRF': '1',
        },
      },
      (res) => {
        let text = '';
        res.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, text });
        });
      },
    );
    req.on('error', reject);
    req.end(body);
  });
  if (answer.status !== 201) throw new Error(`publishing answered ${String(answer.status)}: ${answer.text}`);
  return (JSON.parse(answer.text) as { item: { id: string } }).item.id; // 201: the API's checked answer
}

export interface Fanout {
  readonly phones: number;
  readonly status: string;
  readonly targeted: number;
  readonly sent: number;
  readonly failed: number;
  readonly pruned: number;
  /** Phones with a working subscription that got nothing. */
  readonly lost: number;
  /** Copies a phone got beyond the first. */
  readonly doubled: number;
  /** From the publish's commit to the last answer recorded. */
  readonly seconds: number;
  readonly perSecond: readonly { second: number; accepted: number }[];
}

/** Phones that should get a notification now: a live subscription the push service still knows. */
export const reachablePhones = (db: TestDatabase) =>
  db.db.collection('devices').countDocuments({ push_status: 'active', push_endpoint: /\/load-/ });

/** Waits until the push service has accepted `n` notifications. */
export async function untilAccepted(n: number): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if ((await pushCounts()).requests >= n) return;
    await sleep(100);
  }
  throw new Error('the fan-out did not start');
}

/** Waits for the outbox job of `itemId` to end and counts who got what. */
export async function finishedFanout(db: TestDatabase, itemId: string, phones: number): Promise<Fanout> {
  const id = parseId(itemId);
  const deadline = Date.now() + 10 * 60_000;
  let job: Record<string, unknown> | null = null;
  while (Date.now() < deadline) {
    job = await db.db.collection('notification_jobs').findOne({ item_id: id });
    if (job?.['status'] === 'completed' || job?.['status'] === 'failed') break;
    await sleep(250);
  }
  await sleep(3000); // a second copy would still be on its way
  const counts = await pushCounts();
  const status = job?.['status'];
  const created = job?.['created_at'];
  const completed = job?.['completed_at'];
  const got = Object.values(counts.phones);
  const start = created instanceof Date ? Math.floor(created.getTime() / 1000) : 0;
  return {
    phones,
    status: typeof status === 'string' ? status : 'missing',
    targeted: Number(job?.['targeted'] ?? 0),
    sent: Number(job?.['sent'] ?? 0),
    failed: Number(job?.['failed'] ?? 0),
    pruned: Number(job?.['pruned'] ?? 0),
    lost: phones - got.length,
    doubled: got.reduce((sum, n) => sum + n - 1, 0),
    seconds:
      created instanceof Date && completed instanceof Date
        ? Math.round((completed.getTime() - created.getTime()) / 100) / 10
        : 0,
    perSecond: Object.entries(counts.perSecond).map(([second, accepted]) => ({
      second: Number(second) - start,
      accepted,
    })),
  };
}
