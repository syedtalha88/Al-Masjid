// Needy people for the masjid's admins (03 §4 "Needy people", 07 B19, DECISIONS #104, PHASE_05 T5.8): list, add,
// replace, "Update received", close, delete, and the private phone / note. Every save carries `consentConfirmed: true`
// (05 §1). The private part is encrypted here with the field key (AES-256-GCM, context `beneficiaries.private_enc:<id>`
// — bound to the person, F70 / #189) before it reaches the data layer and decrypted only for an admin of the same masjid — each view is audited. The
// repositories re-resolve the masjid under the session's scope, so another masjid answers like an unknown one.
// Every change purges the masjid's CDN tag at once (F67, #180 M7) — the public list is otherwise cached for a day.

import { type DbHandle, idText, newId, parseId } from '@mc/db';
import { listBeneficiariesForAdmin } from '@mc/db/repos';
import {
  type BeneficiaryInput,
  type BeneficiaryStatus,
  createBeneficiary,
  endBeneficiary,
  readBeneficiaryPrivate,
  setBeneficiaryReceived,
  updateBeneficiary,
} from '@mc/db/state';
import {
  adminBeneficiaryListSchema,
  type BeneficiaryPrivate,
  beneficiaryPrivateResultSchema,
  beneficiaryPrivateSchema,
  beneficiaryReceivedResultSchema,
  beneficiaryReceivedSchema,
  type BeneficiarySave,
  beneficiarySavedSchema,
  beneficiarySaveSchema,
} from '@mc/shared/contracts';
import { z } from 'zod';

import { decryptField, encryptField, type FieldKeyRing } from '../crypto/field.ts';
import { defineRoute, type RouteDefinition } from '../http/define-route.ts';
import { ApiProblem } from '../http/problem.ts';
import type { CdnPurgeService } from '../queue/cdn.ts';

export interface BeneficiaryRouteDeps {
  readonly db: DbHandle;
  readonly keyRing: FieldKeyRing;
  /** CDN purge (worker job); absent in unit tests — the one-day cache is then the only bound. */
  readonly cdn?: CdnPurgeService | undefined;
}

/**
 * Associated data of the ciphertext: the field **and the person** (F70 / security review #160 L7, DECISIONS #189) — a
 * value copied into another field, collection or person's record does not decrypt.
 */
const privateContext = (personId: ReturnType<typeof newId>) => `beneficiaries.private_enc:${idText(personId)}`;
/**
 * Values written before #189 were bound to the field only. Read-only fallback: production never wrote any, and a
 * person-bound value never decrypts under it, so it cannot be used to move a newer value to another person.
 */
const LEGACY_PRIVATE_CONTEXT = 'beneficiaries.private_enc';

const Params = z.object({ masjidId: z.string().max(64) });
const PersonParams = z.object({ masjidId: z.string().max(64), id: z.string().max(64) });
const Empty = z.object({});

function masjidIdOf(text: string) {
  const id = parseId(text);
  if (!id) throw new ApiProblem(404, 'MASJID_NOT_FOUND');
  return id;
}

/** A person's id from the path; a malformed one answers like an unknown person. */
function personIdOf(text: string) {
  const id = parseId(text);
  if (!id) throw new ApiProblem(404, 'BENEFICIARY_NOT_FOUND');
  return id;
}

const personOf = (body: BeneficiarySave): BeneficiaryInput => ({
  displayName: body.displayName,
  category: body.category,
  reason: body.reason,
  reasonLocale: body.reasonLocale,
  vpa: body.vpa,
  payeeName: body.payeeName,
  capPaise: body.capPaise,
  zakatEligible: body.zakatEligible,
  consentConfirmed: body.consentConfirmed,
});

/** A save never ends a person: the contract knows the three states it can leave. */
const listedStatus = (status: BeneficiaryStatus) =>
  status === 'fulfilled' || status === 'upi_stopped' ? status : ('active' as const);

/** The ciphertext of a private part that says something, bound to the person; `null` for an empty one. */
function encryptPrivate(
  ring: FieldKeyRing,
  value: BeneficiaryPrivate,
  personId: ReturnType<typeof newId>,
): string | null {
  if (value.phone === undefined && value.note === undefined) return null;
  return encryptField(ring, JSON.stringify(value), privateContext(personId));
}

/** Decrypts a person's private part (person-bound; field-only values from before #189 as a fallback). */
function decryptPrivate(ring: FieldKeyRing, value: string, personId: ReturnType<typeof newId>): string {
  try {
    return decryptField(ring, value, privateContext(personId));
  } catch {
    return decryptField(ring, value, LEGACY_PRIVATE_CONTEXT);
  }
}

export function adminBeneficiaryRoutes(deps: BeneficiaryRouteDeps): RouteDefinition[] {
  const { db, keyRing } = deps;
  const writes = [{ bucket: 'adminWrites', key: 'session' }] as const;
  /**
   * The public needy list changed: purge `m-<masjidId>`, merged per masjid over a few seconds and behind takedown purges
   * (security re-review N-M1). Never throws; a failed enqueue is logged and leaves the one-day cache.
   */
  const purge = async (masjidId: ReturnType<typeof masjidIdOf>, now: Date) => {
    await deps.cdn?.purgeMasjidSoon(idText(masjidId), now);
  };
  return [
    defineRoute({
      method: 'get',
      path: '/masjids/:masjidId/beneficiaries',
      summary: 'Needy people: active (least-funded first), then fulfilled, then closed — never the private part (B19)',
      tags: ['masjid'],
      auth: 'session',
      request: { params: Params },
      responses: { 200: adminBeneficiaryListSchema },
      handler: async ({ auth, params, reply }) => {
        const { people } = await listBeneficiariesForAdmin(db, auth.scope, masjidIdOf(params.masjidId));
        // Deleted people are not listed (the repository leaves them out); the contract does not know them.
        return reply(200, {
          people: people.flatMap((person) =>
            person.status === 'deleted' ? [] : [{ ...person, status: person.status }],
          ),
        });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/masjids/:masjidId/beneficiaries',
      summary: 'Add a needy person — only with `consentConfirmed: true` (≤ 100 active); the UPI details are audited',
      tags: ['masjid'],
      auth: 'session',
      rateLimit: writes,
      request: { params: Params, body: beneficiarySaveSchema },
      responses: { 201: beneficiarySavedSchema },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        const id = newId(); // known before the insert, so the private part can be bound to the person
        const privateEnc = body.private ? encryptPrivate(keyRing, body.private, id) : null;
        const created = await createBeneficiary(db, auth.scope, {
          id,
          masjidId: masjidIdOf(params.masjidId),
          person: personOf(body),
          ...(privateEnc === null ? {} : { privateEnc }),
          now: clock.now(),
          requestId,
        });
        await purge(masjidIdOf(params.masjidId), clock.now());
        return reply(201, { ...created, status: 'active' as const });
      },
    }),
    defineRoute({
      method: 'patch',
      path: '/masjids/:masjidId/beneficiaries/:id',
      summary:
        'Replace a listed person’s details (consent confirmed again; a UPI change is audited old → new; `private`: object = replace, null = remove, absent = keep)',
      tags: ['masjid'],
      auth: 'session',
      rateLimit: writes,
      request: { params: PersonParams, body: beneficiarySaveSchema },
      responses: { 200: beneficiarySavedSchema },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        const id = personIdOf(params.id);
        const privateEnc =
          body.private === undefined ? undefined : body.private && encryptPrivate(keyRing, body.private, id);
        const { status } = await updateBeneficiary(db, auth.scope, {
          masjidId: masjidIdOf(params.masjidId),
          id,
          person: personOf(body),
          privateEnc,
          now: clock.now(),
          requestId,
        });
        await purge(masjidIdOf(params.masjidId), clock.now());
        return reply(200, { id: params.id.toLowerCase(), status: listedStatus(status) });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/masjids/:masjidId/beneficiaries/:id/received',
      summary: 'Update what the person has received (history row; reaching the cap fulfils and hides them)',
      tags: ['masjid'],
      auth: 'session',
      rateLimit: writes,
      request: { params: PersonParams, body: beneficiaryReceivedSchema },
      responses: { 200: beneficiaryReceivedResultSchema },
      handler: async ({ auth, params, body, clock, requestId, reply }) => {
        const result = await setBeneficiaryReceived(db, auth.scope, {
          masjidId: masjidIdOf(params.masjidId),
          id: personIdOf(params.id),
          receivedPaise: body.receivedPaise,
          now: clock.now(),
          requestId,
        });
        await purge(masjidIdOf(params.masjidId), clock.now());
        return reply(200, {
          status: listedStatus(result.status),
          fundedPermille: result.fundedPermille,
        });
      },
    }),
    defineRoute({
      method: 'post',
      path: '/masjids/:masjidId/beneficiaries/:id/close',
      summary: 'Close a person — help is no longer needed (final; data purged 90 days later)',
      tags: ['masjid'],
      auth: 'session',
      rateLimit: writes,
      request: { params: PersonParams },
      responses: { 204: Empty },
      handler: async ({ auth, params, clock, requestId, reply }) => {
        await endBeneficiary(db, auth.scope, {
          masjidId: masjidIdOf(params.masjidId),
          id: personIdOf(params.id),
          as: 'closed',
          now: clock.now(),
          requestId,
        });
        await purge(masjidIdOf(params.masjidId), clock.now());
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'delete',
      path: '/masjids/:masjidId/beneficiaries/:id',
      summary: 'Remove a person — a mistake, or they asked to be removed (final; data purged 90 days later)',
      tags: ['masjid'],
      auth: 'session',
      rateLimit: writes,
      request: { params: PersonParams },
      responses: { 204: Empty },
      handler: async ({ auth, params, clock, requestId, reply }) => {
        await endBeneficiary(db, auth.scope, {
          masjidId: masjidIdOf(params.masjidId),
          id: personIdOf(params.id),
          as: 'deleted',
          now: clock.now(),
          requestId,
        });
        await purge(masjidIdOf(params.masjidId), clock.now());
        return reply(204, {});
      },
    }),
    defineRoute({
      method: 'get',
      path: '/masjids/:masjidId/beneficiaries/:id/private',
      summary: 'The person’s private phone / note, decrypted for an admin of this masjid (each view is audited)',
      tags: ['masjid'],
      auth: 'session',
      rateLimit: writes,
      request: { params: PersonParams },
      responses: { 200: beneficiaryPrivateResultSchema },
      handler: async ({ auth, params, clock, requestId, reply }) => {
        const id = personIdOf(params.id);
        const encrypted = await readBeneficiaryPrivate(db, auth.scope, {
          masjidId: masjidIdOf(params.masjidId),
          id,
          now: clock.now(),
          requestId,
        });
        if (encrypted === null) return reply(200, { private: null });
        // Our own ciphertext, but still parsed: nothing unexpected is sent on.
        const parsed = beneficiaryPrivateSchema.parse(JSON.parse(decryptPrivate(keyRing, encrypted, id)));
        return reply(200, { private: parsed });
      },
    }),
  ];
}
