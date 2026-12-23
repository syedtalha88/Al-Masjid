/** The alerts the server's watch may raise (a subset of `ADMIN_ALERT_TYPES`: nothing else can be sent from the host). */
export const SERVER_ALERT_TYPES = ['server_disk', 'server_memory', 'server_service'] as const;
export type ServerAlertType = (typeof SERVER_ALERT_TYPES)[number];

export type OpsCommand = { readonly kind: 'jobs' } | { readonly kind: 'alert'; readonly type: ServerAlertType };

const isServerAlert = (value: string | undefined): value is ServerAlertType =>
  value !== undefined && (SERVER_ALERT_TYPES as readonly string[]).includes(value);

/**
 * Parses the arguments of `ops.mjs`.
 *
 * @returns the command, or null for anything unknown (missing, extra or unlisted words).
 */
export function parseOpsCommand(args: readonly string[]): OpsCommand | null {
  const [kind, type, ...rest] = args;
  if (kind === 'jobs' && type === undefined) return { kind: 'jobs' };
  if (kind === 'alert' && isServerAlert(type) && rest.length === 0) return { kind: 'alert', type };
  return null;
}

/** Exit codes of `ops.mjs alert`; watch.sh acts on them. */
export const ALERT_EXIT = {
  /** The push is on its way. */
  handedOver: 0,
  /** Nobody could be told. */
  failed: 1,
  /** Only Sentry was told (Redis is away): asking this environment's other containers would only send the same report. */
  sentryOnly: 75,
} as const;

/** @returns the exit code for an alert whose push was enqueued or not, with or without Sentry. */
export function alertExit(pushed: boolean, reported: boolean): number {
  if (pushed) return ALERT_EXIT.handedOver;
  return reported ? ALERT_EXIT.sentryOnly : ALERT_EXIT.failed;
}

/** What Sentry shows (and mails): one issue per kind of server problem. */
export class ServerProblemError extends Error {
  constructor(type: ServerAlertType) {
    super(`server watch: ${type}`);
    this.name = 'ServerProblemError';
  }
}
