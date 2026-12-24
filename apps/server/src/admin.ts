// Entrypoint: api-admin (admin.<domain>/api/admin/*, /api/super/*, /api/hooks/*). No business logic here.
import {
  adminRoutes,
  alertService,
  cdnPurgeService,
  clearRedisRateLimits,
  createAdminApp,
  createJobQueues,
  createLogger,
  createMailHold,
  jobMonitor,
  keyRingFromEnv,
  mailerFromEnv,
  mediaStoreFromEnv,
  privateStoreFromEnv,
  pushNotifier,
  QUEUE_PREFIX,
  redisChallengeStore,
  redisEmailCodeStore,
  redisGoogleFlowStore,
  redisRegistrationTicketStore,
  SEAL_MIN_BITS,
  SEAL_MIN_BITS_LOCAL,
  sealKeysFromEnv,
  sessionAuthenticator,
  signInAlerter,
  startHttpServer,
  videoLookupFromEnv,
} from '@mc/api';
import { BRAND } from '@mc/shared/brand';
import { systemClock } from '@mc/shared/clock';

import { openApiConnections } from './connections.ts';
import { WORKER_HEARTBEAT_KEY } from './heartbeat.ts';
import { bootEnv, exitOnUncaughtError, onShutdownSignal } from './lifecycle.ts';
import { startServerSentry } from './sentry.ts';
import { loadTestHooks } from './test-hooks-loader.ts';

const env = bootEnv('api-admin', process);
const logger = createLogger({ process: 'api-admin', level: env.LOG_LEVEL, release: env.RELEASE });
const sentry = startServerSentry({
  dsn: env.SENTRY_DSN,
  release: env.RELEASE,
  environment: env.APP_ENV,
  process: 'api-admin',
});
const mailHold = createMailHold();
// Held notices ("your login was ended") are in memory only: they go out before a fatal error ends the process too (review of
// DECISIONS #232, AP6). A mail over TLS can take longer than an error report, so there is more time than elsewhere.
exitOnUncaughtError(logger, process, () => Promise.allSettled([mailHold.flush(), sentry?.flush()]), 10_000);
const connections = openApiConnections(
  {
    process: 'api-admin',
    mongoUri: env.MONGODB_URI_ADMIN,
    database: env.MONGODB_DB_NAME,
    redisUrl: env.REDIS_URL_ADMIN,
    local: env.APP_ENV === 'local',
  },
  logger,
);
// The API only enqueues (after a publish commits); the worker sends (T4.4, 04 R7).
const queues = createJobQueues(connections.redis);
const alerts = alertService(queues, logger);
// T9.5: a dead worker cannot report itself, so this process watches it (logs, Sentry, Super Admin push).
const monitor = jobMonitor({
  redis: connections.redis,
  queues,
  prefix: QUEUE_PREFIX,
  heartbeatKey: WORKER_HEARTBEAT_KEY,
  logger,
  alerts,
  report: sentry?.report,
});
const pepper = Buffer.from(env.SESSION_PEPPER, 'base64'); // validated: ≥ 32 bytes (env.ts)
const mailer = mailerFromEnv(env);
// e2e hooks only for APP_ENV=local + NODE_ENV=test AND a runtime-test build (10 §3, DECISIONS #31).
const hooks = await loadTestHooks(env, 'api-admin', logger, undefined, {
  admin: { db: connections.db, pepper, adminOrigin: env.ADMIN_ORIGIN, queues, logger },
  resetRateLimits: () => clearRedisRateLimits(connections.redis, 'rl:adm:'),
  redis: connections.redis,
});
const clock = hooks?.clock ?? systemClock;
const { app } = createAdminApp({
  adminOrigin: env.ADMIN_ORIGIN,
  authenticate: sessionAuthenticator({ db: connections.db, pepper, clock }),
  ...adminRoutes({
    db: connections.db,
    pepper,
    adminOrigin: env.ADMIN_ORIGIN,
    keyRing: keyRingFromEnv(env),
    // T8.4 (#173): ★ "Show contact" opens sealed grievance contacts with the private half (absent → 503).
    ...(env.GRIEVANCE_SEAL_PRIVATE_KEY && env.GRIEVANCE_SEAL_KEY_ID
      ? {
          sealKeys: sealKeysFromEnv(
            {
              GRIEVANCE_SEAL_PRIVATE_KEY: env.GRIEVANCE_SEAL_PRIVATE_KEY,
              GRIEVANCE_SEAL_KEY_ID: env.GRIEVANCE_SEAL_KEY_ID,
              GRIEVANCE_SEAL_OLD_KEYS: env.GRIEVANCE_SEAL_OLD_KEYS,
            },
            { minBits: env.APP_ENV === 'local' ? SEAL_MIN_BITS_LOCAL : SEAL_MIN_BITS },
          ),
        }
      : {}),
    // 04 §3: RP ID = the admin host (env.ts checks it equals ADMIN_ORIGIN's hostname), exact origin.
    rp: { id: env.RP_ID, name: BRAND.adminName, origin: env.ADMIN_ORIGIN },
    challenges: redisChallengeStore(connections.redis),
    // Demo plan D5 (#199): e-mail login codes — only while SMTP is configured (otherwise the buttons hide).
    // D5e: masjid self-registration tickets (a proved applicant address, 30 minutes; Redis `chal:reg:`).
    registrationTickets: redisRegistrationTicketStore(connections.redis),
    // D5f: and the new-login alert to a masjid admin's sign-in address.
    mailHold,
    ...(mailer
      ? {
          mailer,
          emailCodes: redisEmailCodeStore(connections.redis, pepper),
          signInAlert: signInAlerter({ db: connections.db, keyRing: keyRingFromEnv(env), mailer, mailHold, logger }),
        }
      : {}),
    // D5d (#199): Google sign-in — only with both GOOGLE_* values (otherwise the button hides).
    ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? {
          google: {
            config: {
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
              redirectUri: `${env.ADMIN_ORIGIN.replace(/\/$/, '')}/api/admin/auth/google/callback`,
            },
            flows: redisGoogleFlowStore(connections.redis),
            fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }),
          },
        }
      : {}),
    logger,
    // T3.6: Cloudinary on staging/production, a local directory locally (MEDIA_STORE).
    media: { store: mediaStoreFromEnv(env), origin: env.MEDIA_ORIGIN },
    // T8.5: encrypted legal-order documents (Cloudinary `raw` + `authenticated`; a private local directory locally).
    privateFiles: privateStoreFromEnv(env),
    // T6.1: YouTube oEmbed + thumbnail copies on staging/production; a mock without network locally (VIDEO_LOOKUP).
    video: await videoLookupFromEnv(env),
    notifier: pushNotifier(queues, logger),
    // T4.6: alerts are enqueued here, sent by the worker; the Super Admin's test alert exists outside production only.
    alerts,
    // T8.2: takedowns purge the post's cached responses (enqueued here, purged by the worker).
    cdn: cdnPurgeService(queues, logger),
    testAlerts: env.APP_ENV !== 'production',
    // T5.2: the UPI change-lock hold (env.ts refuses < 1440 in production).
    paymentHoldMinutes: env.PAYMENT_HOLD_MINUTES,
  }),
  rateLimiter: connections.rateLimiter,
  health: connections.health,
  jobsHealth: () => monitor.ok(),
  logger,
  release: env.RELEASE,
  trustedProxyMode: env.TRUSTED_PROXY_MODE,
  ...(sentry ? { reportError: sentry.report } : {}),
  ...(hooks ? { clock: hooks.clock, testRoutes: hooks.routes } : {}),
});
const stopMonitor = monitor.start();
const server = await startHttpServer(app, env.PORT, '0.0.0.0', logger, { uploads: true });
logger.info({ port: server.port, appEnv: env.APP_ENV }, 'api-admin listening');

onShutdownSignal(async (signal) => {
  logger.info({ signal }, 'shutting down: draining in-flight requests');
  stopMonitor();
  await server.shutdown();
  await mailHold.flush(); // notices kept back to be merged (AN5)
  await queues.close();
  await connections.close();
  await sentry?.flush();
  logger.info('api-admin stopped');
}, process);
