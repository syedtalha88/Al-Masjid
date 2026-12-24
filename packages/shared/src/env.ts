/**
 * Environment variables for every process (01_ARCHITECTURE §7, DECISIONS #7).
 *
 * Each server process parses its own variable set at boot and refuses to start when a variable is
 * missing, invalid, or **forbidden for that process** (credential split: a compromised `api-public`
 * container must not hold admin/system credentials). Errors list variable *names* only — never values.
 *
 * Uses only platform APIs available in both Node and browsers (no Buffer), so the client parsers can
 * live in the same module.
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------------------------------
// Types & errors
// ---------------------------------------------------------------------------------------------------

/** The four server-side processes. */
export const SERVER_PROCESSES = ['api-public', 'api-admin', 'worker', 'migrate'] as const;
export type ServerProcess = (typeof SERVER_PROCESSES)[number];

/** The two browser bundles. */
export const CLIENT_APPS = ['app', 'admin'] as const;
export type ClientApp = (typeof CLIENT_APPS)[number];

/** A raw environment (e.g. `process.env` or `import.meta.env`). */
export type EnvSource = Readonly<Record<string, unknown>>;

export interface EnvProblem {
  /** Variable name. */
  readonly name: string;
  /** Why it was rejected. Never contains the variable's value. */
  readonly reason: string;
}

/** Thrown when an environment is missing variables, has invalid ones, or holds forbidden ones. */
export class EnvError extends Error {
  override readonly name = 'EnvError';
  readonly target: ServerProcess | `${ClientApp}-client`;
  readonly problems: readonly EnvProblem[];

  constructor(target: ServerProcess | `${ClientApp}-client`, problems: readonly EnvProblem[]) {
    super(
      [
        `Invalid environment for ${target} — refusing to start. Problems (names only, values are never printed):`,
        ...problems.map((problem) => `  - ${problem.name}: ${problem.reason}`),
      ].join('\n'),
    );
    this.target = target;
    this.problems = problems;
  }
}

// ---------------------------------------------------------------------------------------------------
// Forbidden variables per process (01 §7, last paragraph)
// ---------------------------------------------------------------------------------------------------

type Matcher = string | RegExp;

const FORBIDDEN: Readonly<Record<ServerProcess, readonly Matcher[]>> = {
  'api-public': [
    'MONGODB_URI_ADMIN',
    'MONGODB_URI_SYSTEM',
    'MONGODB_URI_MIGRATOR',
    /^CLOUDINARY_API_/,
    'VAPID_PRIVATE_KEY',
    'CF_API_TOKEN_PURGE',
    'SESSION_PEPPER',
    /^FIELD_ENCRYPTION_KEY/,
    'FIELD_ENCRYPTION_OLD_KEYS',
    // Grievance contacts are sealed here with the public key only; opening needs api-admin's private key (#173).
    'GRIEVANCE_SEAL_PRIVATE_KEY',
    'GRIEVANCE_SEAL_OLD_KEYS',
    // Other processes' Redis ACL users (security review S-L5): admin/worker reach the job queues.
    'REDIS_URL_ADMIN',
    'REDIS_URL_WORKER',
    // Sign-in mail and Google sign-in are api-admin's only (DECISIONS #199).
    'SMTP_PASS',
    'GOOGLE_CLIENT_SECRET',
  ],
  'api-admin': [
    'MONGODB_URI_SYSTEM',
    'MONGODB_URI_MIGRATOR',
    'MONGODB_URI_PUBLIC',
    'VAPID_PRIVATE_KEY',
    'CF_API_TOKEN_PURGE',
    'REDIS_URL_PUBLIC',
    'REDIS_URL_WORKER',
  ],
  worker: [
    /^GRIEVANCE_SEAL_/,
    'SMTP_PASS',
    'GOOGLE_CLIENT_SECRET',
    'MONGODB_URI_PUBLIC',
    'MONGODB_URI_ADMIN',
    'MONGODB_URI_MIGRATOR',
    'SESSION_PEPPER',
    'REDIS_URL_PUBLIC',
    'REDIS_URL_ADMIN',
  ],
  // Not listed in 01 §7; least privilege: the migrator holds only its own DB credential.
  migrate: [
    'MONGODB_URI_PUBLIC',
    'MONGODB_URI_ADMIN',
    'MONGODB_URI_SYSTEM',
    'SESSION_PEPPER',
    'VAPID_PRIVATE_KEY',
    /^CLOUDINARY_API_/,
    'CF_API_TOKEN_PURGE',
    /^FIELD_ENCRYPTION_KEY/,
    'FIELD_ENCRYPTION_OLD_KEYS',
    /^GRIEVANCE_SEAL_/,
    /^REDIS_URL_/,
    'SMTP_PASS',
    'GOOGLE_CLIENT_SECRET',
  ],
};

/**
 * Returns the names of variables present in `source` that `process` must not have.
 * A variable counts as present when the key exists at all, even with an empty value.
 *
 * @param process - the process being booted.
 * @param source - raw environment.
 * @returns sorted list of forbidden variable names found (empty when clean).
 */
export function findForbiddenVars(process: ServerProcess, source: EnvSource): string[] {
  const matchers = FORBIDDEN[process];
  return Object.keys(source)
    .filter((name) => source[name] !== undefined)
    .filter((name) => matchers.some((matcher) => (typeof matcher === 'string' ? matcher === name : matcher.test(name))))
    .sort();
}

// ---------------------------------------------------------------------------------------------------
// Field schemas
// ---------------------------------------------------------------------------------------------------

const APP_ENVS = ['local', 'staging', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/** Decodes standard or URL-safe base64 to its byte length; `null` when not valid base64. */
function base64ByteLength(value: string): number | null {
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) return null;
  const standard = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = standard + '='.repeat((4 - (standard.length % 4)) % 4);
  try {
    return atob(padded).length;
  } catch {
    return null;
  }
}

const nonEmpty = z.string().trim().min(1, { error: 'must not be empty' });

const base64Bytes = (bytes: number, exact: boolean) =>
  nonEmpty.refine(
    (value) => {
      const length = base64ByteLength(value);
      return length !== null && (exact ? length === bytes : length >= bytes);
    },
    { error: `must be base64 encoding ${exact ? 'exactly' : 'at least'} ${String(bytes)} bytes` },
  );

const port = z.coerce
  .number({ error: 'must be a port number' })
  .int({ error: 'must be a port number' })
  .min(1, { error: 'must be a port number' })
  .max(65535, { error: 'must be a port number' });

const hostname = nonEmpty.regex(
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i,
  {
    error: 'must be a bare hostname (no scheme, port or path)',
  },
);

/** An origin like `https://app.example.com` (no path). `http` only for localhost-style hosts. */
const origin = (allowHttpAnywhere: boolean) =>
  nonEmpty
    .refine(
      (value) => {
        try {
          const url = new URL(value);
          const isLocalHost = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
          const protocolOk =
            url.protocol === 'https:' || (url.protocol === 'http:' && (allowHttpAnywhere || isLocalHost));
          return protocolOk && url.origin === value.replace(/\/$/, '');
        } catch {
          return false;
        }
      },
      {
        error: allowHttpAnywhere
          ? 'must be an origin like https://host (no path)'
          : 'must be an https origin like https://host (no path)',
      },
    )
    .transform((value) => value.replace(/\/$/, ''));

/** `mongodb[+srv]://<user>:<password>@…` with the process's own user; TLS required outside local. */
const mongoUri = (user: string, isLocal: boolean) =>
  nonEmpty
    .regex(/^mongodb(\+srv)?:\/\//, { error: 'must be a mongodb:// or mongodb+srv:// URI' })
    .refine((value) => new RegExp(`^mongodb(\\+srv)?://${user}:[^@/]+@`).test(value), {
      error: `must authenticate as the "${user}" user (one MongoDB user per process — DECISIONS #7)`,
    })
    .refine(
      (value) =>
        isLocal ||
        ((value.startsWith('mongodb+srv://') || /[?&](tls|ssl)=true(&|$)/i.test(value)) &&
          !/[?&](tls|ssl)=false(&|$)/i.test(value)),
      { error: 'must use TLS outside local (mongodb+srv:// or tls=true, never tls=false)' },
    );

/** `redis[s]://<acl-user>:<password>@host:port` with the process's own ACL user (04 §12.2). */
const redisUrl = (user: string) =>
  nonEmpty
    .regex(/^rediss?:\/\//, { error: 'must be a redis:// or rediss:// URL' })
    .refine((value) => new RegExp(`^rediss?://${user}:[^@/]+@[^/]+`).test(value), {
      error: `must authenticate as the "${user}" Redis ACL user`,
    });

/** P-256 public key, uncompressed point, base64url (65 bytes). */
const vapidPublicKey = nonEmpty.refine((value) => base64ByteLength(value) === 65, {
  error: 'must be a base64url VAPID public key (65 bytes)',
});

/** Turns a schema into "required outside local, optional in local" (external services mocked locally — 01 §6). */
const requiredOutsideLocal = <T extends z.ZodType>(schema: T, isLocal: boolean) =>
  isLocal ? schema.optional() : schema;

// ---------------------------------------------------------------------------------------------------
// Server schemas
// ---------------------------------------------------------------------------------------------------

/** Variables every server process has (the migrator needs no origins). */
function baseShape() {
  return {
    NODE_ENV: z.enum(['development', 'test', 'production'], { error: 'must be development, test or production' }),
    APP_ENV: z.enum(APP_ENVS, { error: 'must be local, staging or production' }),
    LOG_LEVEL: z.enum(LOG_LEVELS, { error: `must be one of ${LOG_LEVELS.join(', ')}` }).default('info'),
    SENTRY_DSN: z.url({ protocol: /^https$/, error: 'must be an https Sentry DSN' }).optional(),
    MONGODB_DB_NAME: nonEmpty.regex(/^[A-Za-z0-9_-]{1,38}$/, { error: 'must be 1–38 letters, digits, _ or -' }),
    /** Build release (git SHA), baked into the Docker image; `dev` when unset (health, logs, Sentry). */
    RELEASE: nonEmpty
      .regex(/^[A-Za-z0-9._-]{1,64}$/, { error: 'must be 1–64 of A-Z a-z 0-9 . _ -' })
      .optional()
      .default('dev'),
  };
}

/** "Common (all server processes)" in 01 §7. */
function commonShape(isLocal: boolean) {
  return {
    ...baseShape(),
    APP_ORIGIN: origin(isLocal),
    ADMIN_ORIGIN: origin(isLocal),
    MEDIA_ORIGIN: origin(isLocal),
    TRUSTED_PROXY_MODE: z.enum(['cloudflare', 'none'], { error: 'must be cloudflare or none' }),
  };
}

/**
 * Grievance contact sealing (PHASE_08 T8.4, DECISIONS #173): api-public holds the RSA public key, api-admin the private
 * key (+ old ones for rotation) — base64 of the PEM text. Required in production; elsewhere optional (without it a
 * grievance is accepted but a contact is refused — staging before the owner installs a pair, O53).
 */
const sealPem = () => nonEmpty.regex(/^[A-Za-z0-9+/=]{200,8000}$/, { error: 'must be the base64 of a PEM key' });
const sealKeyId = () => nonEmpty.regex(/^[a-z0-9-]{1,32}$/, { error: 'must be 1–32 of a-z, 0-9, -' });

// Optional except in production (the helper's "local" flag is "not production" here).
function grievanceSealPublicShape(appEnv: AppEnv) {
  const isProduction = appEnv === 'production';
  return {
    GRIEVANCE_SEAL_PUBLIC_KEY: requiredOutsideLocal(sealPem(), !isProduction),
    GRIEVANCE_SEAL_KEY_ID: requiredOutsideLocal(sealKeyId(), !isProduction),
  };
}

function grievanceSealPrivateShape(appEnv: AppEnv) {
  const isProduction = appEnv === 'production';
  return {
    GRIEVANCE_SEAL_PRIVATE_KEY: requiredOutsideLocal(sealPem(), !isProduction),
    GRIEVANCE_SEAL_KEY_ID: requiredOutsideLocal(sealKeyId(), !isProduction),
    /** Previous private keys: `id:base64pem,…`. */
    GRIEVANCE_SEAL_OLD_KEYS: nonEmpty.optional(),
  };
}

function fieldEncryptionShape() {
  return {
    FIELD_ENCRYPTION_KEY: base64Bytes(32, true),
    FIELD_ENCRYPTION_KEY_ID: nonEmpty.regex(/^[a-z0-9-]{1,32}$/, { error: 'must be 1–32 of a-z, 0-9, -' }),
    /** Previous keys for rotation: `id:base64,id:base64`. */
    FIELD_ENCRYPTION_OLD_KEYS: nonEmpty
      .refine(
        (value) =>
          value.split(',').every((entry) => {
            const [id, key, ...rest] = entry.split(':');
            return (
              rest.length === 0 &&
              id !== undefined &&
              /^[a-z0-9-]{1,32}$/.test(id) &&
              key !== undefined &&
              base64ByteLength(key) === 32
            );
          }),
        { error: 'must be a comma-separated list of id:base64key (32-byte keys)' },
      )
      .transform((value) =>
        value.split(',').map((entry) => {
          const [id = '', key = ''] = entry.split(':');
          return { id, key };
        }),
      )
      .optional(),
  };
}

const paymentHoldMinutes = (isProduction: boolean) =>
  z.coerce
    .number({ error: 'must be a whole number of minutes' })
    .int({ error: 'must be a whole number of minutes' })
    .min(isProduction ? 1440 : 1, { error: isProduction ? 'must be ≥ 1440 (24 h) in production' : 'must be ≥ 1' });

/** Cloudinary credentials (DECISIONS #40); api-admin and worker each get their own API key. */
const cloudinaryShape = (isLocal: boolean) => ({
  CLOUDINARY_CLOUD_NAME: requiredOutsideLocal(
    nonEmpty.regex(/^[A-Za-z0-9_-]{1,64}$/, { error: 'must be a Cloudinary cloud name' }),
    isLocal,
  ),
  CLOUDINARY_API_KEY: requiredOutsideLocal(
    nonEmpty.regex(/^\d{6,20}$/, { error: 'must be a numeric API key' }),
    isLocal,
  ),
  CLOUDINARY_API_SECRET: requiredOutsideLocal(
    nonEmpty.regex(/^[A-Za-z0-9_-]{16,64}$/, { error: 'must be a Cloudinary API secret' }),
    isLocal,
  ),
});

/**
 * Where api-admin keeps images (PHASE_03 T3.6): `cloudinary` (required outside local) or `files` — a local directory
 * (`MEDIA_DIR`, local only) served by the local stack's media site, so local work never uses the real account.
 */
const mediaStoreShape = (isLocal: boolean) => ({
  MEDIA_STORE: isLocal
    ? z.enum(['cloudinary', 'files'], { error: 'must be cloudinary or files' }).default('files')
    : z.literal('cloudinary', { error: 'must be cloudinary outside local' }).default('cloudinary'),
  MEDIA_DIR: isLocal ? nonEmpty.optional() : z.undefined({ error: 'is for local only' }).optional(),
});

/**
 * How api-admin checks bayan links (PHASE_06 T6.1): `youtube` — YouTube's oEmbed + thumbnail (required outside local) —
 * or `mock` (local default: no network, every id playable except the test ids that stand for private / deleted ones).
 */
const videoLookupShape = (isLocal: boolean) => ({
  VIDEO_LOOKUP: isLocal
    ? z.enum(['youtube', 'mock'], { error: 'must be youtube or mock' }).default('mock')
    : z.literal('youtube', { error: 'must be youtube outside local' }).default('youtube'),
});

/**
 * Outgoing sign-in mail (demo plan D5, DECISIONS #199) — optional, all or nothing: without `SMTP_HOST` the e-mail
 * sign-in is hidden. Outside local the connection must be TLS (465) or STARTTLS (587) with a user; locally Mailpit
 * (port 1025, no user) shows the codes.
 */
const mailShape = () => ({
  SMTP_HOST: hostname.optional(),
  SMTP_PORT: port.optional(),
  SMTP_USER: nonEmpty.max(200).optional(),
  SMTP_PASS: nonEmpty.max(500).optional(),
  MAIL_FROM: nonEmpty
    .regex(/^[^<>\r\n]{0,80}<[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+>$|^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/, {
      error: 'must be an address, or a name and <address>',
    })
    .optional(),
});

/**
 * Google sign-in for masjid admins (demo plan D5d, DECISIONS #199) — optional, both or neither: a Google Cloud OAuth
 * "Web application" client whose redirect URI is `<ADMIN_ORIGIN>/api/admin/auth/google/callback`. Without them the
 * Google button is hidden.
 */
const googleShape = () => ({
  GOOGLE_CLIENT_ID: z
    .string()
    .regex(/^[0-9]{1,30}-[a-z0-9]{1,64}\.apps\.googleusercontent\.com$/, { error: 'must be a Google OAuth client ID' })
    .optional(),
  GOOGLE_CLIENT_SECRET: nonEmpty.max(200).optional(),
});

const SERVER_SCHEMAS = {
  'api-public': (appEnv: AppEnv) => {
    const isLocal = appEnv === 'local';
    return z.object({
      ...commonShape(isLocal),
      MONGODB_URI_PUBLIC: mongoUri('mc_public', isLocal),
      REDIS_URL_PUBLIC: redisUrl('rl_public'),
      TURNSTILE_SECRET: requiredOutsideLocal(nonEmpty, isLocal),
      ...grievanceSealPublicShape(appEnv),
      PORT: port,
    });
  },
  'api-admin': (appEnv: AppEnv) => {
    const isLocal = appEnv === 'local';
    return z.object({
      ...commonShape(isLocal),
      ...fieldEncryptionShape(),
      MONGODB_URI_ADMIN: mongoUri('mc_admin', isLocal),
      REDIS_URL_ADMIN: redisUrl('admin'),
      SESSION_PEPPER: base64Bytes(32, false),
      RP_ID: hostname,
      ...cloudinaryShape(isLocal),
      ...mediaStoreShape(isLocal),
      ...videoLookupShape(isLocal),
      TURNSTILE_SECRET: requiredOutsideLocal(nonEmpty, isLocal),
      VAPID_PUBLIC_KEY: vapidPublicKey,
      PAYMENT_HOLD_MINUTES: paymentHoldMinutes(appEnv === 'production'),
      ...grievanceSealPrivateShape(appEnv),
      ...mailShape(),
      ...googleShape(),
      PORT: port,
    });
  },
  worker: (appEnv: AppEnv) => {
    const isLocal = appEnv === 'local';
    return z.object({
      ...commonShape(isLocal),
      ...fieldEncryptionShape(),
      MONGODB_URI_SYSTEM: mongoUri('mc_system', isLocal),
      REDIS_URL_WORKER: redisUrl('worker'),
      VAPID_PUBLIC_KEY: vapidPublicKey,
      VAPID_PRIVATE_KEY: base64Bytes(32, true),
      VAPID_SUBJECT: nonEmpty.regex(/^(mailto:[^@\s]+@[^@\s]+|https:\/\/\S+)$/, {
        error: 'must be a mailto: or https: contact',
      }),
      ...cloudinaryShape(isLocal),
      CF_API_TOKEN_PURGE: requiredOutsideLocal(nonEmpty, isLocal),
      CF_ZONE_ID: requiredOutsideLocal(
        nonEmpty.regex(/^[a-f0-9]{32}$/, { error: 'must be a 32-character hex zone id' }),
        isLocal,
      ),
      PAYMENT_HOLD_MINUTES: paymentHoldMinutes(appEnv === 'production'),
      // Staging only (demo plan D8, DECISIONS #204): `demo` takes the dev seed ("Test Masjid …", placeholder library)
      // out so only the demo masjid shows; `test` keeps it written. Default `demo` until after the 19 Dec 2026 demo.
      STAGING_SEED: z.preprocess(
        (value) => (value === '' ? undefined : value),
        z.enum(['demo', 'test'], { error: 'must be demo or test' }).default('demo'),
      ),
    });
  },
  migrate: (appEnv: AppEnv) =>
    z.object({
      ...baseShape(),
      MONGODB_URI_MIGRATOR: mongoUri('mc_migrator', appEnv === 'local'),
    }),
} as const;

/** Parsed, validated environment of one server process. */
export type ServerEnv<P extends ServerProcess> = z.output<ReturnType<(typeof SERVER_SCHEMAS)[P]>>;

/**
 * Values that pass the schemas but must never reach production (security review S-M2): Cloudflare's documented
 * Turnstile test secrets and the placeholders `infra/vps/make-env.sh` writes for services a phase does not use yet
 * (PROGRESS F31). Name → test; the value itself is never echoed.
 */
const PRODUCTION_PLACEHOLDERS: Readonly<Record<string, (value: string) => boolean>> = {
  TURNSTILE_SECRET: (value) => /^[123]x0+AA$/.test(value),
  MONGODB_URI_PUBLIC: (value) => /not-set/i.test(value),
  MONGODB_URI_ADMIN: (value) => /not-set/i.test(value),
  MONGODB_URI_SYSTEM: (value) => /not-set/i.test(value),
  MONGODB_URI_MIGRATOR: (value) => /not-set/i.test(value),
  CLOUDINARY_API_KEY: (value) => /^0+$/.test(value),
  CLOUDINARY_API_SECRET: (value) => /not-set/i.test(value),
  CF_API_TOKEN_PURGE: (value) => /not-set/i.test(value),
  CF_ZONE_ID: (value) => /^0+$/.test(value),
};

/** Cross-field rules that only make sense on the whole object. */
function crossFieldProblems(env: Record<string, unknown>): EnvProblem[] {
  const problems: EnvProblem[] = [];
  const appEnv = env['APP_ENV'];
  if (appEnv === 'production') {
    for (const [name, isPlaceholder] of Object.entries(PRODUCTION_PLACEHOLDERS)) {
      const value = env[name];
      if (typeof value === 'string' && isPlaceholder(value)) {
        problems.push({ name, reason: 'is a test/placeholder value — set the real one before production' });
      }
    }
  }
  if (appEnv !== 'local') {
    if (env['NODE_ENV'] !== 'production')
      problems.push({ name: 'NODE_ENV', reason: `must be production when APP_ENV=${String(appEnv)}` });
    if ('TRUSTED_PROXY_MODE' in env && env['TRUSTED_PROXY_MODE'] !== 'cloudflare') {
      problems.push({
        name: 'TRUSTED_PROXY_MODE',
        reason: 'must be cloudflare outside local (origin sits behind Cloudflare)',
      });
    }
  }
  if (['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM'].some((name) => env[name] !== undefined)) {
    const set = (name: string) => typeof env[name] === 'string' || typeof env[name] === 'number';
    for (const name of ['SMTP_HOST', 'SMTP_PORT', 'MAIL_FROM'])
      if (!set(name))
        problems.push({ name, reason: 'missing (sign-in mail needs SMTP_HOST, SMTP_PORT and MAIL_FROM)' });
    if (set('SMTP_USER') !== set('SMTP_PASS'))
      problems.push({
        name: set('SMTP_USER') ? 'SMTP_PASS' : 'SMTP_USER',
        reason: 'missing (user and password go together)',
      });
    if (appEnv !== 'local') {
      if (env['SMTP_PORT'] !== 465 && env['SMTP_PORT'] !== 587)
        problems.push({ name: 'SMTP_PORT', reason: 'must be 465 (TLS) or 587 (STARTTLS) outside local' });
      if (!set('SMTP_USER')) problems.push({ name: 'SMTP_USER', reason: 'missing (required outside local)' });
    }
  }
  if ((env['GOOGLE_CLIENT_ID'] === undefined) !== (env['GOOGLE_CLIENT_SECRET'] === undefined)) {
    problems.push({
      name: env['GOOGLE_CLIENT_ID'] === undefined ? 'GOOGLE_CLIENT_ID' : 'GOOGLE_CLIENT_SECRET',
      reason: 'missing (Google sign-in needs the client ID and its secret)',
    });
  }
  if (typeof env['RP_ID'] === 'string' && typeof env['ADMIN_ORIGIN'] === 'string') {
    if (new URL(env['ADMIN_ORIGIN']).hostname !== env['RP_ID']) {
      problems.push({
        name: 'RP_ID',
        reason: 'must equal the hostname of ADMIN_ORIGIN (passkey relying party — 04 §3)',
      });
    }
  }
  return problems;
}

/**
 * Converts Zod issues into name-only problems. A variable that is absent from `source` is reported as
 * "missing"; otherwise the schema's own message is used (our messages never include values, and Zod 4
 * does not echo input unless `reportInput` is enabled, which we never do).
 */
function toProblems(issues: readonly z.core.$ZodIssue[], source: EnvSource): EnvProblem[] {
  return issues.map((issue) => {
    const name = issue.path.map(String).join('.') || '(root)';
    const raw = source[name];
    const missing = raw === undefined || (typeof raw === 'string' && raw.trim() === '');
    return { name, reason: missing ? 'missing' : issue.message };
  });
}

/**
 * Parses and validates the environment for one server process.
 *
 * Order of checks: (1) forbidden variables for this process, (2) per-variable schema, (3) cross-field
 * rules. All problems found are reported together.
 *
 * @param process - which process is booting.
 * @param source - raw environment, normally `process.env`.
 * @returns the typed, frozen environment.
 * @throws {EnvError} listing every missing / invalid / forbidden variable by name (never by value).
 */
export function loadServerEnv<P extends ServerProcess>(process: P, source: EnvSource): Readonly<ServerEnv<P>> {
  const problems: EnvProblem[] = findForbiddenVars(process, source).map((name) => ({
    name,
    reason: `forbidden in ${process} (this process must not hold this credential — DECISIONS #7)`,
  }));

  const appEnvResult = z.enum(APP_ENVS).safeParse(source['APP_ENV']);
  if (!appEnvResult.success) {
    problems.push({
      name: 'APP_ENV',
      reason: source['APP_ENV'] === undefined ? 'missing' : 'must be local, staging or production',
    });
    throw new EnvError(process, problems);
  }

  // TypeScript cannot correlate `SERVER_SCHEMAS[P]` with `ServerEnv<P>` for a generic P (correlated-union
  // limitation); the map is keyed by process, so the builder for P produces exactly ServerEnv<P>.
  const schema = SERVER_SCHEMAS[process](appEnvResult.data) as unknown as z.ZodType<ServerEnv<P>>;
  const result = schema.safeParse(source);
  if (!result.success) problems.push(...toProblems(result.error.issues, source));
  else problems.push(...crossFieldProblems(result.data));

  if (problems.length > 0 || !result.success) throw new EnvError(process, problems);
  return Object.freeze(result.data);
}

// ---------------------------------------------------------------------------------------------------
// Client (build-time) env — only VITE_PUBLIC_* may reach a bundle (04 §11, CLAUDE.md §8)
// ---------------------------------------------------------------------------------------------------

export const CLIENT_ENV_PREFIX = 'VITE_PUBLIC_';

const apiBase = nonEmpty.regex(/^\/[a-z0-9/_-]*$/, {
  error: 'must be a same-origin path like /api/v1 (APIs are same-origin, no CORS — DECISIONS #6)',
});

/**
 * An optional client variable where `''` means unset: CI passes every variable to the Docker build
 * (`--build-arg NAME`), and a GitHub variable that does not exist arrives as an empty string.
 */
const optionalClient = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const adminClientSchema = z.object({
  VITE_PUBLIC_API_BASE: apiBase,
  // Admins receive alert pushes (01 §5.8 alert-send), so the admin bundle needs the public VAPID key too.
  VITE_PUBLIC_VAPID_PUBLIC_KEY: vapidPublicKey,
  VITE_PUBLIC_SENTRY_DSN: optionalClient(z.url({ protocol: /^https$/, error: 'must be an https Sentry DSN' })),
  VITE_PUBLIC_APP_ORIGIN: origin(false),
  VITE_PUBLIC_MEDIA_ORIGIN: origin(false),
  // Staging builds only (deploy-staging.yml): ships /_dev/showcase as a lazy chunk (DECISIONS #58).
  VITE_PUBLIC_SHOWCASE: optionalClient(z.enum(['true', 'false'], { error: 'must be true or false' })),
});

const appClientSchema = adminClientSchema.extend({
  VITE_PUBLIC_TURNSTILE_SITE_KEY: nonEmpty.regex(/^[0-9A-Za-z_-]{10,}$/, { error: 'must be a Turnstile site key' }),
});

export type AppClientEnv = z.output<typeof appClientSchema>;
export type AdminClientEnv = z.output<typeof adminClientSchema>;

/**
 * Validates a client bundle's build-time env (`import.meta.env`).
 *
 * Any `VITE_*` variable that is not `VITE_PUBLIC_*` is rejected so a secret can never be exposed by a
 * prefix mistake; Vite's own `MODE`/`DEV`/`PROD`/`BASE_URL`/`SSR` keys are ignored.
 *
 * @param app - which bundle (`app` = musalli PWA, `admin` = admin PWA).
 * @param source - the raw build env.
 * @returns the typed, frozen client env.
 * @throws {EnvError} listing missing/invalid/non-public variables by name.
 */
export function parseClientEnv(app: 'app', source: EnvSource): Readonly<AppClientEnv>;
export function parseClientEnv(app: 'admin', source: EnvSource): Readonly<AdminClientEnv>;
export function parseClientEnv(app: ClientApp, source: EnvSource): Readonly<AppClientEnv | AdminClientEnv> {
  const target = `${app}-client` as const;
  const problems: EnvProblem[] = Object.keys(source)
    .filter((name) => name.startsWith('VITE_') && !name.startsWith(CLIENT_ENV_PREFIX))
    .sort()
    .map((name) => ({ name, reason: `client variables must start with ${CLIENT_ENV_PREFIX}` }));

  const result = (app === 'app' ? appClientSchema : adminClientSchema).safeParse(source);
  if (!result.success) problems.push(...toProblems(result.error.issues, source));
  if (problems.length > 0 || !result.success) throw new EnvError(target, problems);
  return Object.freeze(result.data);
}

/** Cloudflare's published Turnstile test keys (`1x000…`, `2x000…`, `3x000…`): they protect nothing. */
const TURNSTILE_TEST_KEY = /^[123]x0{10}/;

/** True when an origin belongs to a test environment: this computer, or a `…-staging` host. */
const isTestOrigin = (value: string): boolean => {
  const { hostname } = new URL(value);
  return hostname === 'localhost' || hostname.endsWith('.localhost') || /(?:^|[.-])staging\./.test(hostname);
};

/**
 * The production gate for a client bundle's settings (PHASE_09 T9.6): when the build is for production
 * (`MC_BUILD_ENV=production`, set only by the production web image), a value copied from staging or from a developer's
 * computer fails the build. Each of them would work without an error: a test Turnstile key lets every robot through,
 * and staging origins would send visitors to staging.
 *
 * @param env - the validated client env ({@link parseClientEnv}).
 * @param buildEnv - `MC_BUILD_ENV`; anything but `production` passes.
 * @throws {EnvError} naming the variables (never their values).
 */
export function assertProductionClient(
  app: ClientApp,
  env: Readonly<AdminClientEnv | AppClientEnv>,
  buildEnv: string | undefined,
): void {
  if (buildEnv !== 'production') return;
  const problems: EnvProblem[] = (['VITE_PUBLIC_APP_ORIGIN', 'VITE_PUBLIC_MEDIA_ORIGIN'] as const)
    .filter((name) => isTestOrigin(env[name]))
    .map((name) => ({ name, reason: 'is a staging or local address; production needs its own' }));
  if ('VITE_PUBLIC_TURNSTILE_SITE_KEY' in env && TURNSTILE_TEST_KEY.test(env.VITE_PUBLIC_TURNSTILE_SITE_KEY)) {
    problems.push({
      name: 'VITE_PUBLIC_TURNSTILE_SITE_KEY',
      reason: 'is a Cloudflare test key; it lets robots through',
    });
  }
  if (env.VITE_PUBLIC_SHOWCASE === 'true') {
    problems.push({ name: 'VITE_PUBLIC_SHOWCASE', reason: 'is for staging builds only' });
  }
  if (problems.length > 0) throw new EnvError(`${app}-client`, problems);
}
