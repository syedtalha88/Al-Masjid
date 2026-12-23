// Rate limits (03 §2, PHASE_01 T1.6): `rate-limiter-flexible` on Redis — keys under the process's own ACL prefix
// (`rl:pub:` for api-public, `rl:adm:` for api-admin; 04 §12.2) — with an in-memory limiter per process as insurance
// when Redis is unreachable (limits still hold, per process, and the API stays up). Unit tests use the memory
// implementation. Exceeding a bucket → 429 `RATE_LIMITED` with `Retry-After`.
import { createHash } from 'node:crypto';

import type { Request } from 'express';
import type { Redis } from 'ioredis';
import { RateLimiterMemory, RateLimiterRedis, RateLimiterRes } from 'rate-limiter-flexible';

import { clientIp, rateLimitIpKey, rateLimitWideIpKey, type TrustedProxyMode } from './client-ip.ts';
import { ApiProblem } from './problem.ts';

/**
 * One bucket: `points` requests per `durationSec` seconds. `wide` (IP buckets only, opt-in): an IPv6 client also counts
 * its /48 in a sibling bucket {@link WIDE_BUCKET_FACTOR}× the size (review L-2). Opt-in because a carrier /48 holds many
 * subscribers: on a public bucket (QR scans after Jumu'ah) one /48 could lock out first-time musallis (review L3).
 */
export interface RateLimitBucket {
  readonly points: number;
  readonly durationSec: number;
  readonly wide?: true;
}

const HOUR = 3600;
const DAY = 24 * HOUR;

/** 03 §2. "…/IP" buckets are coarse (CGNAT) secondary keys next to a device/session/credential bucket. */
export const RATE_LIMITS = {
  deviceRegister: { points: 5, durationSec: HOUR }, // per Turnstile-verified client
  deviceRegisterIp: { points: 300, durationSec: HOUR },
  codeResolve: { points: 30, durationSec: 60 }, // per device, or IP without one
  follow: { points: 60, durationSec: HOUR },
  ameen: { points: 120, durationSec: HOUR },
  deviceSelf: { points: 120, durationSec: HOUR }, // GET/PATCH/DELETE /devices/me, GET …/follows (review L2)
  publicReads: { points: 1200, durationSec: 60 }, // versions + ameen counts per IP — generous (CGNAT, Jumu'ah peaks)
  reports: { points: 10, durationSec: DAY },
  grievancesIp: { points: 5, durationSec: DAY },
  adminLoginIp: { points: 30, durationSec: 600, wide: true }, // DECISIONS #81 (several admins on one Wi-Fi)
  adminLoginCredential: { points: 20, durationSec: HOUR },
  // E-mail codes (DECISIONS #199, security review D7 M1): sign-in / register codes count per (address hash, client IP),
  // so a stranger cannot use up an admin's own requests; invite codes per invite, step-up / add-address codes per session.
  adminEmailCodeHour: { points: 5, durationSec: HOUR },
  adminEmailCodeDay: { points: 10, durationSec: DAY },
  // …and per address from everywhere: ≤ 30 codes a day × 5 tries each (the code store) = ≤ 150 guesses / 10^6 a day,
  // and an inbox gets ≤ 30 mails a day. Wrong codes have no daily budget of their own: it let anyone lock an admin out.
  // Codes to a signed-in admin (step-up, add address) have totals of their own: per admin, and per address to add
  // (DECISIONS #232, AP4, AQ1), so public requests for login codes can't use them up, nor the other way round.
  adminEmailAddressDay: { points: 30, durationSec: DAY },
  // Checks of invite / step-up / add-address codes (keys an outsider does not hold).
  adminEmailCheckDay: { points: 20, durationSec: DAY },
  adminRegisterIp: { points: 5, durationSec: DAY }, // self-registration requests per IP (DECISIONS #201)
  // Register codes go to any address (review D7 M3): ≤ 5 an hour per IP, ≤ 100 a day in all — below the mail
  // provider's daily quota, so registration spam can never stop admins' sign-in codes.
  adminRegisterCodeIp: { points: 5, durationSec: HOUR },
  adminRegisterMailDay: { points: 100, durationSec: DAY },
  adminWrites: { points: 120, durationSec: HOUR }, // per session
  adminUploads: { points: 30, durationSec: HOUR }, // per masjid
  superWrites: { points: 600, durationSec: HOUR }, // per session
  // F66 / audit H1 (#153): every route that declares no limit of its own counts here, per IP **and per route**, so no
  // read depends on the CDN alone. As generous as `publicReads` (CGNAT, Jumu'ah peaks); a cache hit never reaches it.
  routeDefault: { points: 1200, durationSec: 60 },
} as const satisfies Readonly<Record<string, RateLimitBucket>>;

export type BucketName = keyof typeof RATE_LIMITS;

/** `firstRefusal`: this request is the first one over the limit in the current window (review L-7). */
export type RateLimitDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly retryAfterSec: number; readonly firstRefusal: boolean };

/**
 * How much larger a bucket's wide sibling is (review L-2): an IPv6 client counts under its /64 in the bucket and under
 * its /48 in the wide sibling, so one site cannot multiply the limit by rotating through its 65 536 /64s. Only buckets
 * marked `wide` have a sibling.
 */
export const WIDE_BUCKET_FACTOR = 10;

/** Counts one request of `key` against `bucket` (or against its {@link WIDE_BUCKET_FACTOR}× wide sibling). */
export interface RateLimiter {
  consume(bucket: BucketName, key: string, width?: 'narrow' | 'wide'): Promise<RateLimitDecision>;
}

/** Redis key prefixes the ACL users may write (04 §12.2). */
export type RateLimitPrefix = 'rl:pub:' | 'rl:adm:';

/**
 * Keys are hashed before they reach the store: an IP or a session id never sits in Redis in clear text (03 §0 —
 * client IPs are never stored). 16 bytes of SHA-256 keep distinct clients distinct.
 */
const hashKey = (key: string): string => createHash('sha256').update(key).digest('base64url').slice(0, 22);

type Limiter = RateLimiterMemory | RateLimiterRedis;

async function decide(limiter: Limiter, key: string): Promise<RateLimitDecision> {
  try {
    await limiter.consume(hashKey(key));
    return { allowed: true };
  } catch (rejection) {
    // A limit rejection is a RateLimiterRes; anything else (a store error without insurance) is a real error.
    if (rejection instanceof RateLimiterRes) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil(rejection.msBeforeNext / 1000)),
        firstRefusal: rejection.consumedPoints === limiter.points + 1,
      };
    }
    throw rejection;
  }
}

type MakeLimiter = (keyPrefix: string, size: { points: number; duration: number }) => Limiter;

function build(buckets: Partial<Record<BucketName, RateLimitBucket>>, make: MakeLimiter): RateLimiter {
  const limiters = new Map<string, Limiter>();
  for (const [name, defaults] of Object.entries(RATE_LIMITS) as [BucketName, RateLimitBucket][]) {
    const size = pointsOf(buckets[name] ?? defaults); // entries of the literal above
    limiters.set(name, make(name, size));
    if (hasWide(name)) {
      limiters.set(`wide:${name}`, make(`wide:${name}`, { ...size, points: size.points * WIDE_BUCKET_FACTOR }));
    }
  }
  return {
    consume(bucket, key, width = 'narrow') {
      const limiter = limiters.get(width === 'wide' ? `wide:${bucket}` : bucket);
      if (!limiter) throw new Error(`unknown rate-limit bucket ${bucket} (${width})`);
      return decide(limiter, key);
    },
  };
}

/**
 * In-memory limiter (unit tests; also the per-process insurance behind the Redis limiter).
 *
 * @param buckets - override bucket sizes (tests); defaults to 03 §2.
 */
export function memoryRateLimiter(buckets: Partial<Record<BucketName, RateLimitBucket>> = {}): RateLimiter {
  return build(buckets, (keyPrefix, size) => new RateLimiterMemory({ keyPrefix, ...size }));
}

/**
 * Redis limiter for a process. Keys: `<prefix><bucket>:<hash>`; TTL = the bucket's window. The ioredis client should
 * be created with `enableOfflineQueue: false` so a Redis outage fails fast into the in-memory insurance limiter.
 *
 * @param prefix - the process's ACL key prefix (`rl:pub:` / `rl:adm:`).
 */
export function redisRateLimiter(
  redis: Redis,
  prefix: RateLimitPrefix,
  buckets: Partial<Record<BucketName, RateLimitBucket>> = {},
): RateLimiter {
  return build(
    buckets,
    (keyPrefix, size) =>
      new RateLimiterRedis({
        storeClient: redis,
        keyPrefix: `${prefix}${keyPrefix}`,
        ...size,
        insuranceLimiter: new RateLimiterMemory({ keyPrefix: `insurance:${keyPrefix}`, ...size }),
      }),
  );
}

/**
 * Deletes every rate-limit counter under `prefix` — for the e2e test hooks only (several auth specs share one client
 * IP within a 10-minute window). Never wired outside test-hook mode.
 *
 * @returns how many counters were deleted.
 */
export async function clearRedisRateLimits(redis: Redis, prefix: RateLimitPrefix): Promise<number> {
  let deleted = 0;
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 200);
    cursor = next;
    if (keys.length > 0) deleted += await redis.del(...keys);
  } while (cursor !== '0');
  return deleted;
}

/** The keys a client's IP counts under in the `ip` buckets: the narrow one, and the /48 of an IPv6 client. */
export interface ClientIpKeys {
  readonly narrow: string;
  readonly wide: string | null;
}

/**
 * Deletes one client's IP counters under `prefix` — for the e2e test hooks only, like {@link clearRedisRateLimits}, but
 * by key name: api-public's Redis user may not SCAN (security review L6) and does not need to. Counters with a scope
 * (the per-route default, one minute) and per-device ones are left alone. Never wired outside test-hook mode.
 *
 * @returns how many counters were deleted.
 */
export async function clearClientRateLimits(
  redis: Redis,
  prefix: RateLimitPrefix,
  client: ClientIpKeys,
): Promise<number> {
  const { narrow, wide } = client;
  const keys = (Object.keys(RATE_LIMITS) as BucketName[]).flatMap((bucket) => [
    `${prefix}${bucket}:${hashKey(narrow)}`,
    ...(wide !== null && hasWide(bucket) ? [`${prefix}wide:${bucket}:${hashKey(wide)}`] : []),
  ]);
  return redis.del(...keys);
}

const pointsOf = (bucket: RateLimitBucket) => ({ points: bucket.points, duration: bucket.durationSec });
const hasWide = (bucket: BucketName): boolean => 'wide' in RATE_LIMITS[bucket];

/** How a route names the client a bucket counts. */
export type RateLimitKey =
  | 'ip'
  | 'session'
  | 'device'
  | 'device_or_ip'
  /**
   * The `:masjidId` of the path — counted only when the session belongs to that masjid, so an admin of another masjid
   * cannot spend its budget with requests that end in 404 (security review #165 M2). Others are counted by their
   * session rules alone.
   */
  | 'own_masjid'
  | ((req: Request) => string | undefined);

/** The authenticated principal's keys for `session` / `device` rules (absent → the rule is skipped). */
export interface PrincipalKeys {
  readonly session?: string | undefined;
  readonly device?: string | undefined;
  /** The session's masjids (lower-case ids) — `own_masjid` rules. */
  readonly masjids?: readonly string[] | undefined;
}

/** One rate-limit rule of a route (`defineRoute({ rateLimit: [...] })`). */
export interface RateLimitRule {
  readonly bucket: BucketName;
  readonly key: RateLimitKey;
  /** Counts the key separately per scope (the default rule: one count per route, F66). */
  readonly scope?: string;
}

/**
 * The rule `defineRoute` applies to a route that declares no `rateLimit` (F66): {@link RATE_LIMITS.routeDefault} per
 * client IP, counted separately for each route.
 */
export const defaultRouteRule = (method: string, path: string): RateLimitRule => ({
  bucket: 'routeDefault',
  key: 'ip',
  scope: `${method.toUpperCase()} ${path}`,
});

/** `own_masjid`: the path's masjid id (lower-cased as `parseId` does) when it is one of the session's masjids. */
function ownMasjidKey(req: Request, masjids: readonly string[] | undefined): string | undefined {
  const id = req.params['masjidId']?.toString().toLowerCase();
  return id !== undefined && masjids?.includes(id) ? id : undefined;
}

const LIMITER = 'rateLimiter';
const PROXY_MODE = 'trustedProxyMode';

/** `res.locals` key the access log reads (request-logger.ts). */
export const RATE_LIMIT_REFUSAL = 'rateLimitRefusal';

/** The one key requests without a usable client IP share in `ip` buckets (review L-1: fail closed, never unlimited). */
const UNKNOWN_IP_KEY = 'ip:unknown';

/** Stores the process's limiter and proxy mode on the app (read by {@link enforceRateLimits}). */
export function installRateLimiter(
  locals: Record<string, unknown>,
  limiter: RateLimiter | undefined,
  mode: TrustedProxyMode,
): void {
  if (limiter) locals[LIMITER] = limiter;
  locals[PROXY_MODE] = mode;
}

const isLimiter = (value: unknown): value is RateLimiter =>
  typeof value === 'object' && value !== null && typeof (value as { consume?: unknown }).consume === 'function';

/**
 * Applies a route's rules in order (middleware step 6, 03 §0). A rule whose key is unavailable (no device id yet) is
 * skipped — routes pair such rules with an IP rule. An `ip` rule is never skipped: an IPv6 client also counts its /48
 * in the bucket's wide sibling (review L-2), and a request without a usable client IP counts under one shared key
 * (review L-1). A route that declares limits on an app without a limiter fails closed (500), so a wiring mistake can
 * never disable rate limiting silently; only `skipWithoutLimiter` (the F66 default rule) is skipped there.
 *
 * @throws ApiProblem 429 `RATE_LIMITED` (with `Retry-After`) when a bucket is exhausted.
 */
export async function enforceRateLimits(
  req: Request,
  rules: readonly RateLimitRule[],
  principal: PrincipalKeys = {},
  options: { readonly skipWithoutLimiter?: boolean } = {},
): Promise<void> {
  if (rules.length === 0) return;
  const limiter: unknown = req.app.locals[LIMITER];
  if (!isLimiter(limiter)) {
    // Only the default rule may be skipped (unit-test apps); `assemble` refuses to build a Cloudflare-facing app without
    // a limiter, so in staging / production it always applies.
    if (options.skipWithoutLimiter === true) return;
    throw new Error('route declares rate limits but the app has no rate limiter');
  }
  const mode = req.app.locals[PROXY_MODE] === 'cloudflare' ? 'cloudflare' : 'none';
  for (const rule of rules) {
    const counts: [string, 'narrow' | 'wide'][] = [];
    if (rule.key === 'ip' || (rule.key === 'device_or_ip' && principal.device === undefined)) {
      const ip = clientIp(req, mode);
      const wide = ip && hasWide(rule.bucket) ? rateLimitWideIpKey(ip) : null;
      counts.push([ip ? rateLimitIpKey(ip) : UNKNOWN_IP_KEY, 'narrow']);
      if (wide) counts.push([wide, 'wide']);
    } else {
      const key =
        rule.key === 'session'
          ? principal.session
          : rule.key === 'device' || rule.key === 'device_or_ip'
            ? principal.device
            : rule.key === 'own_masjid'
              ? ownMasjidKey(req, principal.masjids)
              : rule.key(req);
      if (key !== undefined) counts.push([key, 'narrow']);
    }
    for (const [counted, width] of counts) {
      const key = rule.scope === undefined ? counted : `${rule.scope}|${counted}`;
      const decision = await limiter.consume(rule.bucket, key, width);
      if (!decision.allowed) {
        // Which bucket and width refused — never the key or IP (03 §0); makes a /48 lockout visible (review L3). It rides
        // on the request's own access-log line (requestLogger), so a flood does not double the log volume.
        if (req.res) req.res.locals[RATE_LIMIT_REFUSAL] = { bucket: rule.bucket, width };
        throw new ApiProblem(429, 'RATE_LIMITED', undefined, undefined, {
          'Retry-After': String(decision.retryAfterSec),
        });
      }
    }
  }
}

/**
 * Counts one event against `bucket` from inside a handler — for limits that may only count some outcomes (e.g.
 * failed passkey assertions per credential, security review L3). Apps without a limiter (unit tests) allow everything.
 *
 * @returns the decision (within the limit, or refused — and whether this is the window's first refusal).
 */
export async function consumeInHandler(req: Request, bucket: BucketName, key: string): Promise<RateLimitDecision> {
  const limiter: unknown = req.app.locals[LIMITER];
  if (!isLimiter(limiter)) return { allowed: true };
  return limiter.consume(bucket, key);
}

/**
 * The rate-limit key of the request's client IP (the narrow one: IPv4, or the IPv6 /64), for handler-side limits that
 * combine it with another key (review D7 M1).
 */
export function requestIpKey(req: Request): string {
  return requestIpKeys(req).narrow;
}

/** Both keys of the request's client IP (see {@link ClientIpKeys}). */
export function requestIpKeys(req: Request): ClientIpKeys {
  const mode = req.app.locals[PROXY_MODE] === 'cloudflare' ? 'cloudflare' : 'none';
  const ip = clientIp(req, mode);
  return ip ? { narrow: rateLimitIpKey(ip), wide: rateLimitWideIpKey(ip) } : { narrow: UNKNOWN_IP_KEY, wide: null };
}
