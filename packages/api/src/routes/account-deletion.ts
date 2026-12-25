// "My data" and "Request account deletion" (05 §4, 07 B21 / C2c, DECISIONS #249): a masjid admin sees what is stored about them
// and may ask for the deletion of their account. The request is a task for the Super Admin; nothing is deleted here.
import { type DbHandle, idText } from '@mc/db';
import { listDeletionRequests } from '@mc/db/repos';
import {
  cancelAccountDeletion,
  listPasskeys,
  listSessions,
  readOwnAccount,
  requestAccountDeletion,
} from '@mc/db/state';
import { accountDeletionSchema, myDataSchema, superDeletionRequestsSchema } from '@mc/shared/contracts';
import { z } from 'zod';

import { decryptField, type FieldKeyRing } from '../crypto/field.ts';
import { defineRoute, type RouteDefinition } from '../http/define-route.ts';
import type { AlertService } from '../queue/alerts.ts';
import { EMAIL_CONTEXT } from './admin-email.ts';
import { PHONE_CONTEXT } from './super.ts';

export interface AccountDeletionDeps {
  readonly db: DbHandle;
  /** Decrypts the admin's own phone and sign-in address, for themselves only. */
  readonly keyRing: FieldKeyRing;
  /** Tells the Super Admins that a request waits. */
  readonly alerts?: AlertService | undefined;
}

const Empty = z.object({}).meta({ id: 'Empty' });

/** The signed-in admin's own routes. */
export function adminAccountRoutes(deps: AccountDeletionDeps): RouteDefinition[] {
  const { db, keyRing } = deps;
  return [
    defineRoute({
      method: 'get',
      path: '/auth/my-data',
      summary:
        'What is stored about the signed-in admin: profile (own phone and address in clear), masjids, sessions, passkeys, accepted undertakings, an open deletion request and the removal from the last masjid',
      tags: ['auth'],
      auth: 'session',
      responses: { 200: myDataSchema },
      handler: async ({ auth, clock, reply }) => {
        const account = await readOwnAccount(db, auth.scope);
        const sessions = await listSessions(db, auth.scope, clock.now());
        const passkeys = await listPasskeys(db, auth.scope);
        return reply(200, {
          profile: {
            displayName: account.displayName,
            role: account.role,
            uiLocale: account.uiLocale,
            phone: account.phoneEnc ? decryptField(keyRing, account.phoneEnc, PHONE_CONTEXT) : null,
            email: account.emailEnc ? decryptField(keyRing, account.emailEnc, EMAIL_CONTEXT) : null,
            createdAt: account.createdAt.toISOString(),
            ...(account.lastLoginAt ? { lastLoginAt: account.lastLoginAt.toISOString() } : {}),
          },
          masjids: account.masjids.map((m) => ({
            id: idText(m.id),
            name: m.name,
            role: m.role,
            since: m.since.toISOString(),
          })),
          sessions: sessions.map((s) => ({
            ...(s.uaSummary ? { device: s.uaSummary } : {}),
            createdAt: s.createdAt.toISOString(),
            lastSeenAt: s.lastSeenAt.toISOString(),
          })),
          passkeys: passkeys.map((p) => ({
            label: p.label,
            createdAt: p.createdAt.toISOString(),
            ...(p.lastUsedAt ? { lastUsedAt: p.lastUsedAt.toISOString() } : {}),
          })),
          undertakings: account.undertakings.map((u) => ({
            version: u.version,
            acceptedAt: u.acceptedAt.toISOString(),
          })),
          ...(account.deletionRequestedAt ? { deletionRequestedAt: account.deletionRequestedAt.toISOString() } : {}),
          ...(account.removedAt ? { removedAt: account.removedAt.toISOString() } : {}),
        });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/auth/deletion-request',
      summary:
        'Ask for the deletion of your own account (step-up; masjid admins only): a task for the Super Admin, nothing is deleted or logged out; asking again keeps the first date; 409 once removed from the last masjid',
      tags: ['auth'],
      auth: 'session_step_up',
      // Writes no content: somebody who does not accept the undertaking may still ask to leave.
      undertaking: 'exempt',
      rateLimit: [{ bucket: 'adminWrites', key: 'session' }],
      responses: { 200: accountDeletionSchema },
      handler: async ({ auth, clock, requestId, reply }) => {
        const now = clock.now();
        const { requestedAt, first } = await requestAccountDeletion(db, auth.scope, {
          sessionId: auth.session.sessionId,
          now,
          requestId,
        });
        if (first) {
          void deps.alerts?.raise({
            type: 'account_deletion_requested',
            to: { kind: 'super' },
            // Asking, taking back and asking again rings the Super Admins' phones once a day.
            key: `${idText(auth.session.adminId)}.${now.toISOString().slice(0, 10)}`,
          });
        }
        return reply(200, { requestedAt: requestedAt.toISOString() });
      },
    }),
    defineRoute({
      method: 'delete',
      path: '/auth/deletion-request',
      summary:
        'Take your own deletion request back and keep the account (204 also when there is none; 409 once removed from the last masjid)',
      tags: ['auth'],
      auth: 'session',
      undertaking: 'exempt',
      rateLimit: [{ bucket: 'adminWrites', key: 'session' }],
      responses: { 204: Empty },
      handler: async ({ auth, clock, requestId, reply }) => {
        await cancelAccountDeletion(db, auth.scope, { now: clock.now(), requestId });
        return reply(204, {});
      },
    }),
  ];
}

/** The Super Admin's list (C2c). The work itself is ★ `DELETE /admins/:id/masjids/:masjidId`. */
export function superDeletionRoutes(deps: Pick<AccountDeletionDeps, 'db'>): RouteDefinition[] {
  return [
    defineRoute({
      method: 'get',
      path: '/deletion-requests',
      summary:
        'Admins who asked for the deletion of their account: open requests first, oldest first (at most 200), with their masjids and where they are the only owner; then the last 50 done, `removedAt` = taken out of every masjid',
      tags: ['super'],
      auth: 'super',
      responses: { 200: superDeletionRequestsSchema },
      handler: async ({ auth, reply }) => {
        const requests = await listDeletionRequests(deps.db, auth.scope);
        return reply(200, {
          requests: requests.map((r) => ({
            adminId: idText(r.adminId),
            displayName: r.displayName,
            requestedAt: r.requestedAt.toISOString(),
            ...(r.removedAt ? { removedAt: r.removedAt.toISOString() } : {}),
            masjids: r.masjids.map((m) => ({ id: idText(m.id), name: m.name, role: m.role, onlyOwner: m.onlyOwner })),
          })),
        });
      },
    }),
  ];
}
