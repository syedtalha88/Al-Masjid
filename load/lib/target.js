// Shared by the k6 scripts (PHASE_09 T9.2): where the load goes, and who sends it. k6 JavaScript, not Node.
/* global __ENV */

/** Hosts that are this machine. Everything else is somebody's server. */
const isLocal = (host) => /^(localhost|127\.0\.0\.1|([a-z0-9-]+\.)+localhost)$/.test(host);

/**
 * The origin to send load to.
 *
 * @throws when it is not this machine, unless ALLOW_REMOTE_LOAD repeats its exact host name. A staging run needs the
 *   owner's go and an allowance in Cloudflare and the firewall first (DECISIONS #228).
 */
function targetOrigin(name, fallback) {
  const value = __ENV[name] || fallback;
  const match = /^https:\/\/([a-z0-9.-]+)(:\d{1,5})?$/.exec(value);
  if (!match) throw new Error(`${name} must be an https origin without a path`);
  const host = match[1];
  if (!isLocal(host) && __ENV.ALLOW_REMOTE_LOAD !== host) {
    throw new Error(
      `${host} is not this machine. To send load there, set ALLOW_REMOTE_LOAD=${host} (owner's go first).`,
    );
  }
  return value;
}

export const APP_ORIGIN = targetOrigin('APP_ORIGIN', 'https://app.localhost:8443');
export const ADMIN_ORIGIN = targetOrigin('ADMIN_ORIGIN', 'https://admin.localhost:8443');

/** A whole number from the environment. */
export function size(name, fallback) {
  const value = Number(__ENV[name] || fallback);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a whole number of at least 1`);
  return value;
}

/** Options every script shares: the local stack's own CA, `*.localhost` is Caddy, few tags (the CSV stays small). */
export const COMMON = {
  hosts: { '*.localhost': '127.0.0.1' },
  // Certificates go unchecked only when nothing leaves this machine: the setting counts for every request of a run.
  insecureSkipTLSVerify: [APP_ORIGIN, ADMIN_ORIGIN].every((origin) => isLocal(/^https:\/\/([^:/]+)/.exec(origin)[1])),
  systemTags: ['name', 'status', 'method', 'scenario', 'error_code', 'expected_response'],
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
  userAgent: 'mc-load-test',
};

/** The acceptance limits of T9.2. Never raised to pass: a run that misses them is a finding. */
export const LIMITS = {
  'http_req_duration{kind:read}': ['p(95)<150'],
  http_req_failed: ['rate<0.001'],
  // A dropped iteration is load that was never sent: the result would look better than it is.
  dropped_iterations: ['count<10'],
};

/**
 * One of many phones, as Cloudflare names it to the origin. The rate limits are per address and stay as they are, so
 * the load must come from many. The addresses are the range reserved for benchmarks (RFC 2544).
 */
export const clientAddress = (n) => `198.${18 + ((n >> 16) & 1)}.${(n >> 8) & 255}.${n & 255}`;
