// api-admin auth endpoints that need no WebAuthn verification (03 §4, PHASE_01 T1.8): invite read, current admin,
// own sessions, logout. Registration, login and step-up (SimpleWebAuthn) are in `admin-passkeys.ts`.
import { type DbHandle, idText, isId, parseId, publicScope, scoped } from '@mc/db';
import {
  acceptUndertaking,
  createAddDeviceInvite,
  listPasskeys,
  listSessions,
  readInvite,
  removeAdminPushSubscription,
  removePasskey,
  renamePasskey,
  revokeSessions,
  saveAdminPushSubscription,
} from '@mc/db/state';
import {
  adminMeSchema,
  adminPasskeyListSchema,
  adminPushRemoveSchema,
  adminSessionListSchema,
  inviteInfoSchema,
  inviteLinkSchema,
  passkeyLabelSchema,
  passkeyRemovedSchema,
  pushSubscriptionSchema,
  undertakingAcceptSchema,
} from '@mc/shared/contracts';
import { z } from 'zod';

import { clearCookie, SESSION_COOKIE } from '../auth/cookies.ts';
import { hashToken, newToken } from '../crypto/field.ts';
import { defineRoute, type RouteDefinition } from '../http/define-route.ts';
import { ApiProblem } from '../http/problem.ts';
import type { AccessEndedNotice } from '../mail/access-ended.ts';
import { type AlertService, tellPhones } from '../queue/alerts.ts';

export interface AdminAuthDeps {
  readonly db: DbHandle;
  /** `SESSION_PEPPER` bytes. */
  readonly pepper: Buffer;
  /** `ADMIN_ORIGIN` — "Add another device" links point there. */
  readonly adminOrigin: string;
  /** Super Admin alerts: a passkey removed from a Super Admin account (F81). */
  readonly alerts?: AlertService | undefined;
  /** Tells the person whose login or phones a request ends (#232 AM2). */
  readonly accessEnded?: AccessEndedNotice | undefined;
}

/** Invite and session tokens: 32 random bytes, base64url (43 characters). */
const TOKEN = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const Empty = z.object({}).meta({ id: 'Empty' });

/** The auth routes of api-admin that do not verify passkeys. */
export function adminSessionRoutes(deps: AdminAuthDeps): RouteDefinition[] {
  return [
    defineRoute({
      method: 'get',
      path: '/auth/invite/:token',
      summary: 'Read an invite without using it (uniform 404 when invalid)',
      tags: ['auth'],
      auth: 'none',
      rateLimit: [{ bucket: 'adminLoginIp', key: 'ip' }],
      request: { params: z.object({ token: z.string() }) },
      responses: { 200: inviteInfoSchema },
      handler: async ({ params, clock, reply }) => {
        // Malformed tokens get the same 404 as unknown ones (no oracle on the format either).
        const token = TOKEN.safeParse(params.token);
        const invite = token.success
          ? await readInvite(deps.db, publicScope(), {
              tokenHash: hashToken(token.data, deps.pepper),
              now: clock.now(),
            })
          : null;
        if (!invite) throw new ApiProblem(404, 'INVITE_INVALID');
        return reply(200, {
          adminDisplayName: invite.adminDisplayName,
          masjidNames: [...invite.masjidNames],
          purpose: invite.purpose,
          uiLocale: invite.uiLocale,
          // The Super Admin stays passkey-only; "add another phone" adds a passkey by definition (#199 D5b).
          emailAllowed: invite.role === 'masjid_admin' && invite.purpose !== 'add_device',
        });
      },
    }),
    defineRoute({
      method: 'get',
      path: '/auth/me',
      summary: 'The signed-in admin, their masjids and whether the undertaking must be accepted',
      tags: ['auth'],
      auth: 'session',
      responses: { 200: adminMeSchema },
      handler: async ({ auth, reply }) => {
        const { session, scope } = auth;
        const db = await deps.db.db();
        const ids = session.masjids.map((m) => m.id);
        const names = new Map<string, string>();
        if (ids.length > 0) {
          const docs = await scoped({ scope, db }, 'masjids').find({ _id: { $in: ids } });
          for (const doc of docs) {
            const id: unknown = doc['_id'];
            if (isId(id) && typeof doc['name'] === 'string') names.set(idText(id), doc['name']);
          }
        }
        return reply(200, {
          admin: {
            id: idText(session.adminId),
            displayName: session.displayName,
            role: session.role,
            uiLocale: session.uiLocale,
          },
          masjids: session.masjids.map((m) => ({
            id: idText(m.id),
            name: names.get(idText(m.id)) ?? '',
            role: m.role,
          })),
          undertakingRequired: session.role === 'masjid_admin' && !session.undertakingCurrent,
          ...(session.undertakingVersion ? { undertakingVersion: session.undertakingVersion } : {}),
          readOnly: session.readOnly,
          ...(session.maintenanceBanner ? { maintenanceBanner: { ...session.maintenanceBanner } } : {}),
        });
      },
    }),
    defineRoute({
      method: 'get',
      path: '/auth/sessions',
      summary: 'Own live sessions',
      tags: ['auth'],
      auth: 'session',
      responses: { 200: adminSessionListSchema },
      handler: async ({ auth, clock, reply }) => {
        const sessions = await listSessions(deps.db, auth.scope, clock.now());
        return reply(200, {
          sessions: sessions.map((s) => ({
            id: idText(s.id),
            current: s.id.equals(auth.session.sessionId),
            createdAt: s.createdAt.toISOString(),
            lastSeenAt: s.lastSeenAt.toISOString(),
            ...(s.uaSummary ? { device: s.uaSummary } : {}),
          })),
        });
      },
    }),
    defineRoute({
      method: 'delete',
      path: '/auth/sessions/:id',
      summary: 'Sign out one of your own sessions (204 even for unknown ids)',
      tags: ['auth'],
      auth: 'session',
      undertaking: 'exempt',
      readOnly: 'exempt',
      rateLimit: [{ bucket: 'adminWrites', key: 'session' }],
      request: { params: z.object({ id: z.string().max(64) }) },
      responses: { 204: Empty },
      handler: async ({ auth, params, clock, requestId, res, reply }) => {
        const id = parseId(params.id);
        if (id) {
          await revokeSessions(deps.db, auth.scope, {
            sessionId: id,
            reason: 'revoked_by_admin',
            bySessionId: auth.session.sessionId,
            now: clock.now(),
            requestId,
            onAccessEnded: deps.accessEnded?.(clock.now()),
          });
          if (id.equals(auth.session.sessionId)) clearCookie(res, SESSION_COOKIE);
        }
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'post',
      path: '/auth/undertaking',
      summary: 'Accept the current admin undertaking (B2)',
      tags: ['auth'],
      auth: 'session',
      undertaking: 'exempt',
      readOnly: 'exempt',
      rateLimit: [{ bucket: 'adminWrites', key: 'session' }],
      request: { body: undertakingAcceptSchema },
      responses: { 204: Empty },
      handler: async ({ auth, body, clock, requestId, reply }) => {
        await acceptUndertaking(deps.db, auth.scope, {
          version: body.version,
          now: clock.now(),
          requestId,
        });
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'delete',
      path: '/auth/sessions',
      summary: 'Sign out on every device, this one included',
      tags: ['auth'],
      auth: 'session',
      undertaking: 'exempt',
      readOnly: 'exempt',
      rateLimit: [{ bucket: 'adminWrites', key: 'session' }],
      responses: { 204: Empty },
      handler: async ({ auth, clock, requestId, res, reply }) => {
        // A security step, not a plain logout: it also stops a UPI change asked for from any session (#161 L1).
        await revokeSessions(deps.db, auth.scope, {
          reason: 'revoked_by_admin',
          bySessionId: auth.session.sessionId,
          now: clock.now(),
          requestId,
          onAccessEnded: deps.accessEnded?.(clock.now()),
        });
        clearCookie(res, SESSION_COOKIE);
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'get',
      path: '/auth/passkeys',
      summary: 'Own passkeys (labels and dates only)',
      tags: ['auth'],
      auth: 'session',
      responses: { 200: adminPasskeyListSchema },
      handler: async ({ auth, reply }) => {
        const passkeys = await listPasskeys(deps.db, auth.scope, auth.session.sessionId);
        return reply(200, {
          passkeys: passkeys.map((p) => ({
            id: idText(p.id),
            label: p.label,
            deviceType: p.deviceType,
            backedUp: p.backedUp,
            createdAt: p.createdAt.toISOString(),
            ...(p.lastUsedAt ? { lastUsedAt: p.lastUsedAt.toISOString() } : {}),
            ...(p.current ? { current: true } : {}),
          })),
        });
      },
    }),
    defineRoute({
      method: 'patch',
      path: '/auth/passkeys/:id',
      summary: 'Rename one of your passkeys',
      tags: ['auth'],
      auth: 'session',
      undertaking: 'exempt',
      rateLimit: [{ bucket: 'adminWrites', key: 'session' }],
      request: {
        params: z.object({ id: z.string().max(64) }),
        body: passkeyLabelSchema,
      },
      responses: { 204: Empty },
      handler: async ({ auth, params, body, reply }) => {
        const id = parseId(params.id);
        if (!id || !(await renamePasskey(deps.db, auth.scope, { passkeyId: id, label: body.label }))) {
          throw new ApiProblem(404, 'NOT_FOUND');
        }
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'delete',
      path: '/auth/passkeys/:id',
      summary:
        'Remove one of your passkeys (step-up; never the last way in): every other session and “add another phone” link ends, this session too when it used that passkey, and the e-mail login while another passkey is left (when this session used the removed one: only with `email=remove`)',
      tags: ['auth'],
      auth: 'session_step_up',
      // A security step, like ending sessions: allowed before the undertaking and in read-only mode.
      undertaking: 'exempt',
      readOnly: 'exempt',
      rateLimit: [{ bucket: 'adminWrites', key: 'session' }],
      request: {
        params: z.object({ id: z.string().max(64) }),
        query: z.object({ email: z.literal('remove').optional() }),
      },
      responses: { 200: passkeyRemovedSchema },
      handler: async ({ auth, params, query, clock, requestId, res, reply }) => {
        const id = parseId(params.id);
        const removed = id
          ? await removePasskey(deps.db, auth.scope, {
              passkeyId: id,
              sessionId: auth.session.sessionId,
              endEmailLogin: query.email === 'remove',
              now: clock.now(),
              requestId,
              onAccessEnded: deps.accessEnded?.(clock.now()),
            })
          : null;
        if (!id || !removed) throw new ApiProblem(404, 'NOT_FOUND');
        if (removed.signedOut) clearCookie(res, SESSION_COOKIE);
        if (removed.role === 'super_admin') {
          void deps.alerts?.raise({ type: 'super_passkey_removed', to: { kind: 'super' }, key: idText(id) });
        }
        return reply(200, { signedOut: removed.signedOut, emailLogin: removed.emailLogin });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/auth/passkeys/invite',
      summary: 'Link to add a passkey on another device (72 h, one use; needs a step-up in the last 5 minutes)',
      tags: ['auth'],
      // A new passkey survives every session revocation: confirm with the screen lock first (security review H1).
      auth: 'session_step_up',
      undertaking: 'exempt',
      rateLimit: [{ bucket: 'adminWrites', key: 'session' }],
      responses: {
        201: inviteLinkSchema,
      },
      handler: async ({ auth, clock, requestId, reply }) => {
        const token = newToken();
        const expiresAt = await createAddDeviceInvite(deps.db, auth.scope, {
          tokenHash: hashToken(token, deps.pepper),
          sessionId: auth.session.sessionId,
          now: clock.now(),
          requestId,
        });
        return reply(201, {
          inviteUrl: `${new URL('/invite', deps.adminOrigin).toString()}#${token}`,
          expiresAt: expiresAt.toISOString(),
        });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/auth/logout',
      summary: 'Sign out this session',
      tags: ['auth'],
      auth: 'session',
      undertaking: 'exempt',
      readOnly: 'exempt',
      rateLimit: [{ bucket: 'adminWrites', key: 'session' }],
      responses: { 204: Empty },
      handler: async ({ auth, clock, requestId, res, reply }) => {
        await revokeSessions(deps.db, auth.scope, {
          sessionId: auth.session.sessionId,
          reason: 'logout',
          now: clock.now(),
          requestId,
        });
        clearCookie(res, SESSION_COOKIE);
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'put',
      path: '/auth/push',
      summary:
        "Save this phone's push subscription for the signed-in admin's alerts (an allow-listed push service only); one per session, at most five phones — a phone that loses its place is told",
      tags: ['auth'],
      auth: 'session',
      undertaking: 'exempt',
      readOnly: 'exempt',
      rateLimit: [{ bucket: 'adminWrites', key: 'session' }],
      request: { body: pushSubscriptionSchema },
      responses: { 204: Empty },
      handler: async ({ auth, body, clock, reply }) => {
        const displaced = await saveAdminPushSubscription(
          deps.db,
          auth.scope,
          {
            endpoint: body.endpoint,
            p256dh: body.keys.p256dh,
            auth: body.keys.auth,
            sessionId: auth.session.sessionId, // alerts stop with this session (F65)
          },
          clock.now(),
        );
        if (displaced) tellPhones(deps.alerts, 'alerts_moved', displaced);
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'delete',
      path: '/auth/push',
      summary: "Stop alerts on this phone (removes the signed-in admin's subscription for this endpoint)",
      tags: ['auth'],
      auth: 'session',
      undertaking: 'exempt',
      readOnly: 'exempt',
      rateLimit: [{ bucket: 'adminWrites', key: 'session' }],
      request: { body: adminPushRemoveSchema },
      responses: { 204: Empty },
      handler: async ({ auth, body, reply }) => {
        await removeAdminPushSubscription(deps.db, auth.scope, body.endpoint);
        return reply(204, {});
      },
    }),
  ];
}
