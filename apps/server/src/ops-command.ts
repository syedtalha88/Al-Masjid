/**
 * The alerts the server's watch may raise (a subset of `ADMIN_ALERT_TYPES`: nothing else can be sent from the host). Never
 * rename one: the server's scripts and the app are updated apart from each other, in either order (DECISIONS #269).
 */
export const SERVER_ALERT_TYPES = [
  'server_disk',
  'server_memory',
  'server_cpu',
  'server_service',
  'server_login',
] as const;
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
  /** Only Sentry was told (Redis or the worker is away): this environment's other containers could do no more. */
  sentryOnly: 75,
} as const;

/** @returns the exit code for an alert whose push was enqueued or not, with or without Sentry. */
export function alertExit(pushed: boolean, reported: boolean): number {
  if (pushed) return ALERT_EXIT.handedOver;
  return reported ? ALERT_EXIT.sentryOnly : ALERT_EXIT.failed;
}

/** What Sentry shows (and mails): one issue per kind of server problem and day. */
export class ServerProblemError extends Error {
  constructor(type: ServerAlertType) {
    super(`server watch: ${type}`);
    this.name = 'ServerProblemError';
  }
}

export interface AlertRoutes {
  /** Whether the worker, which sends the pushes, is alive (its heartbeat). Rejects when Redis is away. */
  readonly workerAlive: () => Promise<boolean>;
  /** Enqueues the push; `key` makes it unique. @returns whether it was enqueued. Never rejects. */
  readonly push: (key: string) => Promise<boolean>;
  /** Sends the Sentry report (e-mail); absent without Sentry. */
  readonly report?: ((error: Error, group: readonly string[]) => Promise<void>) | undefined;
}

/**
 * Hands one server alert over: the push, unless the worker is not there to send it (it would go out hours later, when the
 * worker is back, and the host would take it as told), and a Sentry report. The report's group has the day in it (UTC):
 * Sentry mails only new issues, so a problem that lasts would otherwise be mailed once in its life.
 *
 * @returns the exit code for watch.sh ({@link ALERT_EXIT}).
 */
export async function handOverAlert(type: ServerAlertType, routes: AlertRoutes, now: Date): Promise<number> {
  const alive = await routes.workerAlive().catch(() => false);
  // The host decides how often (watch.sh: once a day per problem). Per minute, not per hour: a second problem within the
  // hour of the first one is an alert of its own.
  const pushed = alive && (await routes.push(now.toISOString().slice(0, 16).replace(':', '-')));
  await routes.report?.(new ServerProblemError(type), ['server', type, now.toISOString().slice(0, 10)]);
  return alertExit(pushed, routes.report !== undefined);
}
