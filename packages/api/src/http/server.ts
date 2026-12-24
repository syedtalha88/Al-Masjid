import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { Logger } from 'pino';

import { BODY_TIME_MS, limitBodyTime } from './body-time.ts';
import { UPLOAD_TIME_MS } from './upload.ts';

/** Server timeouts (03 §0). keepAlive > Caddy's idle timeout so Caddy closes first. */
export const SERVER_TIMEOUTS = {
  requestTimeoutMs: BODY_TIME_MS,
  /**
   * For a server with upload routes. Node's limit counts for the whole server, so here it is only the last resort behind
   * the timers per request: a little later than an upload's own limit, whose answer would otherwise never be sent.
   */
  uploadRequestTimeoutMs: UPLOAD_TIME_MS + BODY_TIME_MS,
  headersTimeoutMs: 10_000,
  keepAliveTimeoutMs: 65_000,
} as const;

/** Max time in-flight requests get to finish after SIGTERM before connections are cut (01 §5.1). */
export const DRAIN_TIMEOUT_MS = 10_000;

export interface ServerOptions {
  /** The app has upload routes (api-admin): their bodies may take {@link UPLOAD_TIME_MS}. Default: no. */
  readonly uploads?: boolean;
  /** How long every other body may take (tests only; default {@link BODY_TIME_MS}). */
  readonly bodyTimeMs?: number;
}

export interface RunningServer {
  readonly server: Server;
  /** Port actually bound (useful with port 0 in tests). */
  readonly port: number;
  /**
   * Graceful shutdown: stop accepting connections, close idle keep-alive sockets, let in-flight requests
   * finish for up to `drainTimeoutMs`, then force-close what is left. Idempotent.
   */
  readonly shutdown: (drainTimeoutMs?: number) => Promise<void>;
}

/**
 * Starts an HTTP server for an Express app with the spec's timeouts. Every body has {@link BODY_TIME_MS} to arrive; only
 * an upload that was let in gets longer, and only on a server started with `uploads`.
 *
 * @param listener - the Express app.
 * @param port - port to bind (0 = ephemeral).
 * @param host - interface to bind (`0.0.0.0` in containers).
 * @throws when the port cannot be bound.
 */
export async function startHttpServer(
  listener: RequestListener,
  port: number,
  host: string,
  logger: Logger,
  { uploads = false, bodyTimeMs = BODY_TIME_MS }: ServerOptions = {},
): Promise<RunningServer> {
  const server = createServer(
    {
      requestTimeout: uploads ? SERVER_TIMEOUTS.uploadRequestTimeoutMs : SERVER_TIMEOUTS.requestTimeoutMs,
      headersTimeout: SERVER_TIMEOUTS.headersTimeoutMs,
      keepAliveTimeout: SERVER_TIMEOUTS.keepAliveTimeoutMs,
    },
    (req, res) => {
      limitBodyTime(req, res, bodyTimeMs);
      listener(req, res);
    },
  );

  // Node answers an expectation it doesn't know without a 'request' event, so without a limit for the body, and keeps the
  // connection open. Our clients never send one: refuse it and close.
  server.on('checkExpectation', (_req, res) => {
    res.writeHead(417, { Connection: 'close', 'Content-Length': 0 }).end();
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  let closing: Promise<void> | undefined;
  const shutdown = (drainTimeoutMs = DRAIN_TIMEOUT_MS): Promise<void> => {
    closing ??= new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        logger.warn({ drainTimeoutMs }, 'drain timeout reached; closing remaining connections');
        server.closeAllConnections();
      }, drainTimeoutMs);
      timer.unref();
      server.close(() => {
        clearTimeout(timer);
        resolve();
      });
      server.closeIdleConnections();
    });
    return closing;
  };

  return { server, port: (server.address() as AddressInfo).port, shutdown }; // TCP server → AddressInfo
}
