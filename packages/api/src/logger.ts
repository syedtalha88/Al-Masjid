import { type Logger, type LoggerOptions, pino } from 'pino';

import { loggedError, safeErrorText, withoutRawErrors } from './log-error.ts';

/**
 * Paths redacted from every log line (CLAUDE.md §6 Logging, 04 §10). Request/response logging uses
 * allow-list serializers (http/request-logger.ts), so these are a second line of defence for objects
 * logged by hand.
 */
export const REDACT_PATHS = [
  'authorization',
  'cookie',
  'password',
  'secret',
  'token',
  'turnstileToken',
  'subscription',
  'keys',
  'phone',
  'contact',
  'whatsapp', // Ilm contact numbers (T3.16)
  'endpoint', // push subscriptions (T4.2): a capability URL
  'p256dh',
  'auth', // the push subscription's auth secret (security review L7, #142)
  'push_endpoint',
  'push_p256dh',
  'push_auth',
  '*.*.endpoint',
  '*.*.p256dh',
  '*.*.auth',
  '*.push_endpoint',
  '*.push_p256dh',
  '*.push_auth',
  '*.*.push_endpoint', // a device document inside an error's cause (security re-review L-R5, DECISIONS #144)
  '*.*.push_p256dh',
  '*.*.push_auth',
  '*.auth',
  // Passkey material and other never-log fields (CLAUDE.md §6; WebAuthn arrives in Phase 1).
  'email',
  'pepper',
  'vpa',
  'credential',
  'attestationObject',
  'clientDataJSON',
  'authenticatorData',
  'signature',
  'userHandle',
  '*.authorization',
  '*.cookie',
  '*.password',
  '*.secret',
  '*.token',
  '*.turnstileToken',
  '*.subscription',
  '*.keys',
  '*.phone',
  '*.contact',
  '*.whatsapp',
  '*.endpoint',
  '*.p256dh',
  '*.email',
  '*.pepper',
  '*.vpa',
  '*.credential',
  '*.attestationObject',
  '*.clientDataJSON',
  '*.authenticatorData',
  '*.signature',
  '*.userHandle',
  'headers.authorization',
  'headers.cookie',
  'headers["set-cookie"]',
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
];

export interface CreateLoggerOptions {
  /** Process name (`api-public`, `api-admin`, `worker`, `migrate`) — added to every line. */
  readonly process: string;
  readonly level: pino.LevelWithSilentOrString;
  /** Release identifier (git SHA in images, `dev` locally). */
  readonly release: string;
  /** Destination for tests; defaults to stdout. */
  readonly destination?: pino.DestinationStream;
}

/** The error under `err` of a merge object. */
function errorIn(value: unknown): Error | undefined {
  if (typeof value !== 'object' || value === null || !('err' in value)) return undefined;
  return value.err instanceof Error ? value.err : undefined;
}

/**
 * Creates the structured JSON logger for a server process.
 *
 * Safe by itself (review of DECISIONS #232, AN1): whatever a caller passes, an error is logged only as its
 * `loggedError` — under `err`, under any other key, as the first argument or as a format argument.
 *
 * @returns a pino logger writing JSON lines to stdout (or `destination`), with secret paths redacted.
 */
export function createLogger({ process, level, release, destination }: CreateLoggerOptions): Logger {
  const options: LoggerOptions = {
    level,
    base: { process, release },
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    serializers: { err: loggedError }, // child loggers (pino-http) inherit it
    hooks: {
      logMethod(args, method) {
        const [first, ...rest] = args as unknown[]; // pino types them as (object, message, …values)
        const safe = rest.map((value) => withoutRawErrors(value));
        // Without a message pino takes the error's own, unscrubbed.
        const error = first instanceof Error ? first : errorIn(first);
        if (error && safe.length === 0) safe.push(safeErrorText(error.message, error.name));
        const head = first instanceof Error ? { err: loggedError(first) } : withoutRawErrors(first);
        method.apply(this, [head, ...safe] as Parameters<typeof method>);
      },
    },
  };
  return destination ? pino(options, destination) : pino(options);
}
