// Server error reporting (01 §10, DECISIONS #17, #35; PHASE_00 T0.13). Off unless SENTRY_DSN is set. Every event,
// breadcrumb and span passes `dataCollection` (all off) and the shared scrubber, so no request bodies, headers,
// cookies, query strings, ids, emails, phone numbers or tokens leave the process (CLAUDE.md §2.1, §6 "never log").
// `@sentry/node` stays outside the bundle (a dependency of this package, like BullMQ — DECISIONS #34).
import { scrubEvent, SENTRY_DATA_COLLECTION } from '@mc/shared/observability';
import * as Sentry from '@sentry/node';

export interface ServerSentryOptions {
  readonly dsn: string | undefined;
  readonly release: string;
  readonly environment: string;
  readonly process: 'api-public' | 'api-admin' | 'worker' | 'migrate';
}

export interface ReportContext {
  readonly requestId?: string | undefined;
  /**
   * Makes the reports of one group an issue of their own. Without it Sentry groups by stack trace, so different problems
   * reported from one line of code would be one issue, and only its first event sends an e-mail. Fixed codes only.
   */
  readonly group?: readonly string[] | undefined;
}

export interface ServerSentry {
  /** Reports an unexpected error (the API's 500s, failed jobs) with non-identifying context. */
  readonly report: (error: unknown, context?: ReportContext) => void;
  /** Sends what is queued; call during graceful shutdown. */
  readonly flush: () => Promise<void>;
}

/** 01 §10: errors 100 %, traces 5 %. */
export const TRACES_SAMPLE_RATE = 0.05;

/**
 * Sentry's default integrations without `OnUnhandledRejection` (@sentry/node 11.27): it prints the raw error with its stack
 * to stderr and keeps the process alive (review of DECISIONS #232, AP1). Without it Node turns a promise nobody caught into an
 * uncaught exception, which `OnUncaughtException` reports and `exitOnUncaughtError` logs scrubbed before it ends the process.
 */
const withoutRejectionHandler = <T extends { readonly name: string }>(defaults: T[]): T[] =>
  defaults.filter(({ name }) => name !== 'OnUnhandledRejection');

/** Exact options passed to `Sentry.init` (exported for the unit test). */
export function sentryInitOptions({ dsn, release, environment, process }: ServerSentryOptions & { dsn: string }) {
  return {
    dsn,
    release,
    environment,
    // The container hostname is meaningless; the process name groups events usefully.
    serverName: process,
    initialScope: { tags: { process } },
    dataCollection: SENTRY_DATA_COLLECTION,
    sampleRate: 1,
    tracesSampleRate: TRACES_SAMPLE_RATE,
    integrations: withoutRejectionHandler,
    beforeSend: <T extends object>(event: T): T => scrubEvent(event),
    beforeBreadcrumb: <T extends object>(breadcrumb: T): T => scrubEvent(breadcrumb),
    beforeSendSpan: <T extends object>(span: T): T => scrubEvent(span),
  };
}

/**
 * Starts Sentry for one server process.
 *
 * @returns the reporter, or undefined when no DSN is configured (reporting off).
 */
export function startServerSentry(options: ServerSentryOptions): ServerSentry | undefined {
  if (options.dsn === undefined || options.dsn === '') return undefined;
  Sentry.init(sentryInitOptions({ ...options, dsn: options.dsn }));
  return {
    report: (error, context = {}) => {
      Sentry.withScope((scope) => {
        if (context.requestId !== undefined) scope.setTag('request_id', context.requestId);
        if (context.group !== undefined) scope.setFingerprint([...context.group]);
        Sentry.captureException(error);
      });
    },
    flush: async () => {
      await Sentry.close(2000);
    },
  };
}
