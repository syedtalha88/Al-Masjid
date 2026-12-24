// How long the body of a request may take (03 §0): 15 s for every request, 120 s for an upload that was let in. Node's
// own `requestTimeout` can't tell them apart (one value per server, and it is only looked at every 30 s), so each request
// that has a body gets its own timer, and `withUpload` takes it off after login, rate limits and the masjid check.
import type { IncomingMessage, ServerResponse } from 'node:http';

import { problemBody } from './problem.ts';
import { REQUEST_ID_HEADER } from './request-id.ts';

/** A body must have arrived in full this long after its headers. */
export const BODY_TIME_MS = 15_000;

const timers = new WeakMap<IncomingMessage, NodeJS.Timeout>();

/** Does the request announce a body? Without one of the two headers there is none (RFC 9112 §6.3). */
const hasBody = (req: IncomingMessage): boolean =>
  req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length'] ?? '0') > 0;

/**
 * Starts the timer for the body of `req`. When it runs out before the body is complete, the client gets 400
 * `REQUEST_TIMEOUT` (unless it has an answer already) and the connection is closed. Not 408: browsers answer that by
 * sending the whole request again by themselves, which costs the person mobile data and counts against the rate limits.
 */
export function limitBodyTime(req: IncomingMessage, res: ServerResponse, ms: number): void {
  if (!hasBody(req)) return;
  const timer = setTimeout(() => {
    if (req.complete) return;
    if (res.headersSent) {
      req.socket.destroy(); // answered already, only the rest of the body was still coming
      return;
    }
    const requestId = res.getHeader(REQUEST_ID_HEADER); // set by the app's first middleware
    res.writeHead(400, {
      'Content-Type': 'application/problem+json; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'close',
    });
    res.end(
      JSON.stringify(
        problemBody(400, 'REQUEST_TIMEOUT', { requestId: typeof requestId === 'string' ? requestId : undefined }),
      ),
    );
  }, ms);
  timer.unref();
  timers.set(req, timer);
  req.once('close', () => {
    clearTimeout(timer);
  });
}

/** Takes the timer off: from here on `withUpload` limits the time itself. */
export function liftBodyTime(req: IncomingMessage): void {
  clearTimeout(timers.get(req));
}
