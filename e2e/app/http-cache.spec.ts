import { createServer, type IncomingMessage, request as httpRequest, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';

import { expect, test } from '@mc/config/playwright';
import type { Page } from '@playwright/test';

import { APP_URL } from '../../playwright.config.ts';

// DECISIONS #239: somebody had the server and sent another UPI ID, with an answer that calls itself good for a year. After
// the repair (every masjid gets a new version) the phone must ask the server again and show the right ID, although its own
// HTTP cache still holds that answer. `page.route` switches the browser's cache off, so a small server stands between the
// browser and the stack here and changes the answers. Needs the dev seed (TESTD004 = Test Masjid Delta).

const ITEM = 'seedD0000000';
const STRANGER = 'stranger@okexample';
const RIGHT = 'testmasjid@okexample';
const RAISED = 1_000_000_000;

interface Json {
  [key: string]: unknown;
}
const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null;

/** Passes everything on to the stack; `stranger` decides what the versions and the masjid's details say. */
async function startServer() {
  const state = { stranger: true, versionsAsked: 0 };
  const upstream = new URL(APP_URL);
  const send = upstream.protocol === 'https:' ? httpsRequest : httpRequest;

  const change = (url: URL, body: Json): Json => {
    if (url.pathname.endsWith('/masjids/versions') && !state.stranger) {
      return Object.fromEntries(
        Object.entries(body).map(([id, entry]) => [
          id,
          isJson(entry) ? { ...entry, v: Number(entry['v']) + RAISED } : entry,
        ]),
      );
    }
    if (url.pathname.endsWith('/bundle')) {
      const payment = isJson(body['payment']) ? body['payment'] : {};
      return state.stranger
        ? { ...body, payment: { ...payment, vpa: STRANGER } }
        : { ...body, v: Number(body['v']) + RAISED };
    }
    return body;
  };

  const handle = (incoming: IncomingMessage, outgoing: ServerResponse) => {
    const url = new URL(incoming.url ?? '/', upstream);
    const versions = url.pathname.endsWith('/masjids/versions');
    if (versions) state.versionsAsked += 1;
    const v = Number(url.searchParams.get('v'));
    if (v > RAISED) url.searchParams.set('v', String(v - RAISED));
    const passed = send(
      {
        host: '127.0.0.1',
        port: upstream.port,
        servername: upstream.hostname,
        rejectUnauthorized: false, // the local stack's own certificate
        method: incoming.method,
        path: url.pathname + url.search,
        headers: { ...incoming.headers, host: upstream.host, 'accept-encoding': 'identity' },
      },
      (answer) => {
        const parts: Buffer[] = [];
        answer.on('data', (part: Buffer) => parts.push(part));
        answer.on('end', () => {
          let body = Buffer.concat(parts);
          const headers = { ...answer.headers };
          delete headers['transfer-encoding']; // the body goes out in one piece
          // This server speaks http, and the browser would turn redirects to it into https.
          const csp = headers['content-security-policy'];
          if (typeof csp === 'string') {
            headers['content-security-policy'] = csp.replace('upgrade-insecure-requests;', '');
          }
          if (answer.statusCode === 200 && (versions || url.pathname.endsWith('/bundle'))) {
            body = Buffer.from(JSON.stringify(change(url, JSON.parse(body.toString()) as Json)));
            headers['content-length'] = String(body.length);
            delete headers.etag;
            if (versions && state.stranger) headers['cache-control'] = 'public, max-age=31536000';
          }
          outgoing.writeHead(answer.statusCode ?? 502, headers);
          outgoing.end(body);
        });
      },
    );
    passed.on('error', () => {
      outgoing.writeHead(502).end();
    });
    incoming.pipe(passed);
  };
  const server = createServer(handle);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    state,
    url: `http://localhost:${String((server.address() as AddressInfo).port)}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** Opens the campaign's QR sheet; resolves to the UPI ID written under the code. */
async function shownUpiId(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Show UPI QR Code' }).click();
  return page.getByRole('dialog', { name: 'Pay with UPI' }).locator('[data-vpa]').innerText();
}

for (const worker of ['with', 'without'] as const) {
  test.describe(`${worker} the service worker`, () => {
    test.use({ serviceWorkers: worker === 'with' ? 'allow' : 'block' });

    test('an answer from a break-in that says "good for a year" ends with the repair', async ({ page }) => {
      test.setTimeout(60_000);
      const server = await startServer();
      try {
        await page.goto(`${server.url}/items/${ITEM}`);
        expect(await shownUpiId(page)).toContain(STRANGER);
        if (worker === 'with') {
          const inCharge = () =>
            page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 10_000 });
          // Seen once in about 40 runs: the worker does not start on the first visit. The next one starts it.
          await inCharge().catch(async () => {
            await page.reload();
            await inCharge();
          });
        }
        server.state.stranger = false;
        const before = server.state.versionsAsked;
        await page.reload();
        expect(await shownUpiId(page)).toContain(RIGHT);
        expect(server.state.versionsAsked).toBeGreaterThan(before);
      } finally {
        server.close();
      }
    });
  });
}
