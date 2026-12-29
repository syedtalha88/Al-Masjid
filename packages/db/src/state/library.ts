// Content Library state functions (02 §3, 03 §5, PHASE_03 T3.4, DECISIONS #108): import as draft (★, all or
// nothing), edit, verify, retire — Super Admin only, each in one transaction with its audit entry. `search_text` is
// derived here on every content change (DECISIONS #106), never taken from the caller.
import { librarySearchText, UNFOLDED } from '@mc/domain/search';
import { UUID } from 'mongodb';

import { type DbHandle, type TxContext, withTransaction } from '../client.ts';
import { bumpMasjidVersion, StateError, writeAudit } from '../effects.ts';
import { type DHIKR_OCCASION, type DUA_CATEGORY, type LIBRARY_KIND, LIBRARY_STATUS } from '../schema/enums.ts';
import type { Scope } from '../scope.ts';
import { scoped } from '../scoped.ts';
import { idText, newId, parseId } from '../values.ts';
import { requireSuper } from './guards.ts';

/** Texts per locale; an `undefined` value means "absent" (dropped before writing — the validator wants strings). */
type LocaleTexts = Readonly<Partial<Record<'en' | 'hi' | 'ur' | 'te', string | undefined>>>;
const present = (texts: LocaleTexts | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(texts ?? {}).filter((pair): pair is [string, string] => pair[1] !== undefined));
type Kind = (typeof LIBRARY_KIND)[number];

/** The content of one entry, already validated by the caller's contract (`libraryImportRowSchema`). */
export interface LibraryEntryInput {
  readonly kind: Kind;
  readonly arabic: string;
  readonly transliteration?: LocaleTexts;
  readonly translation: LocaleTexts & { readonly en: string };
  readonly reference: string;
  readonly sourceName: string;
  readonly sourceLicense: string;
  readonly tags?: readonly string[];
  readonly duaCategory?: (typeof DUA_CATEGORY)[number];
  readonly repeat?: number;
  readonly occasions?: readonly (typeof DHIKR_OCCASION)[number][];
}

/** `kind + reference` — what makes two entries the same (unique index `kind_reference_unique`). */
export interface LibraryKey {
  readonly kind: Kind;
  readonly reference: string;
}
export const libraryKey = (entry: LibraryKey): string => `${entry.kind}|${entry.reference}`;

const isDuplicateKey = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;

/** Fields only some kinds carry (02 content_library). */
function assertKindFields(entry: { kind: Kind; duaCategory?: unknown; repeat?: unknown; occasions?: unknown }): void {
  const wrong =
    (entry.duaCategory !== undefined && entry.kind !== 'dua') ||
    ((entry.repeat !== undefined || entry.occasions !== undefined) && entry.kind !== 'dhikr');
  if (wrong) throw new StateError('LIBRARY_FIELD_NOT_FOR_KIND');
}

const searchTextOf = (entry: LibraryEntryInput) =>
  librarySearchText({
    arabic: entry.arabic,
    transliteration: present(entry.transliteration),
    translation: present(entry.translation),
    reference: entry.reference,
    tags: entry.tags ?? [],
  });

/** Existing `kind + reference` pairs among `keys` (any status), read with a projection only. */
async function existingKeys(ctx: TxContext | { db: TxContext['db'] }, keys: readonly LibraryKey[]) {
  if (keys.length === 0) return new Set<string>();
  const docs = await ctx.db
    .collection<{ kind: Kind; reference: string }>('content_library')
    .find(
      {
        kind: { $in: [...new Set(keys.map((key) => key.kind))] },
        reference: { $in: [...new Set(keys.map((key) => key.reference))] },
      },
      { projection: { _id: 0, kind: 1, reference: 1 }, ...('session' in ctx ? { session: ctx.session } : {}) },
    )
    .toArray();
  // Two $in lists use the unique {kind, reference} index but also match crossed pairs: keep the exact ones.
  const wanted = new Set(keys.map(libraryKey));
  return new Set(docs.map(libraryKey).filter((key) => wanted.has(key)));
}

/**
 * Which of `keys` already exist in the library — draft, verified or retired (the dry-run report, DECISIONS #108).
 *
 * @returns the {@link libraryKey} strings that exist.
 * @throws StateError FORBIDDEN unless Super Admin.
 */
export async function findLibraryDuplicates(
  handle: DbHandle,
  scope: Scope,
  keys: readonly LibraryKey[],
): Promise<ReadonlySet<string>> {
  requireSuper(scope);
  return existingKeys({ db: await handle.db() }, keys);
}

/** Inserts `entries` as `draft` with `batchId` in the caller's transaction; a duplicate key refuses all of them. */
async function insertLibraryEntries(
  ctx: TxContext,
  entries: readonly LibraryEntryInput[],
  batchId: UUID,
  now: Date,
): Promise<void> {
  try {
    await scoped(ctx, 'content_library').insertMany(
      entries.map((entry) => ({
        _id: newId(),
        kind: entry.kind,
        arabic: entry.arabic,
        transliteration: present(entry.transliteration),
        translation: present(entry.translation),
        reference: entry.reference,
        source_name: entry.sourceName,
        source_license: entry.sourceLicense,
        tags: [...(entry.tags ?? [])],
        ...(entry.duaCategory === undefined ? {} : { dua_category: entry.duaCategory }),
        ...(entry.repeat === undefined ? {} : { repeat: entry.repeat }),
        ...(entry.occasions === undefined ? {} : { occasions: [...entry.occasions] }),
        status: 'draft',
        import_batch_id: batchId,
        search_text: searchTextOf(entry),
        created_at: now,
        updated_at: now,
      })),
    );
  } catch (error) {
    // Another import inserted the same key in between (unique index) — refuse the whole batch.
    if (isDuplicateKey(error)) throw new StateError('LIBRARY_DUPLICATE');
    throw error;
  }
}

/**
 * ★ Imports entries as `draft` with one new `import_batch_id` — all or nothing, in one transaction, with one
 * `library.import` audit entry.
 *
 * @returns the batch id and how many entries were inserted (all of them).
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED, LIBRARY_DUPLICATE (a `kind + reference` twice in `entries` or already
 *   in the library — nothing is written), LIBRARY_FIELD_NOT_FOR_KIND.
 */
export async function importLibraryEntries(
  handle: DbHandle,
  scope: Scope,
  input: { entries: readonly LibraryEntryInput[]; requestId?: string; now?: Date },
): Promise<{ batchId: UUID; imported: number }> {
  requireSuper(scope, { stepUp: true, ...(input.now ? { now: input.now } : {}) });
  for (const entry of input.entries) assertKindFields(entry);
  if (new Set(input.entries.map(libraryKey)).size !== input.entries.length) throw new StateError('LIBRARY_DUPLICATE');
  const batchId = newId();
  const now = input.now ?? new Date();
  await withTransaction(handle, scope, async (ctx) => {
    if ((await existingKeys(ctx, input.entries)).size > 0) throw new StateError('LIBRARY_DUPLICATE');
    await insertLibraryEntries(ctx, input.entries, batchId, now);
    await writeAudit(ctx, {
      action: 'library.import',
      targetType: 'library_batch',
      targetId: idText(batchId),
      meta: { batch: idText(batchId), entries: input.entries.length },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
  });
  return { batchId, imported: input.entries.length };
}

/** What a Super Admin edit may change (`null` clears an optional field). `kind` never changes. */
export interface LibraryPatch {
  readonly arabic?: string;
  readonly transliteration?: LocaleTexts;
  readonly translation?: LocaleTexts & { readonly en: string };
  readonly reference?: string;
  readonly sourceName?: string;
  readonly sourceLicense?: string;
  readonly tags?: readonly string[];
  readonly duaCategory?: LibraryEntryInput['duaCategory'] | null;
  readonly repeat?: number | null;
  readonly occasions?: LibraryEntryInput['occasions'] | null;
}

/** Fields whose change alters what the entry says — a verified entry goes back to draft (DECISIONS #108). */
const CONTENT_FIELDS = new Set([
  'arabic',
  'transliteration',
  'translation',
  'reference',
  'source_name',
  'source_license',
  'repeat',
  'occasions',
]);

/**
 * Whether an edit is ★ (DECISIONS #266): it changes what the entry says. Followers read those words as coming from a
 * source, so a stolen Super Admin session must not be able to change them. Only the tags and the dua category are not
 * ★; a field added later is until it is listed here.
 */
export function libraryPatchNeedsStepUp(patch: LibraryPatch): boolean {
  return Object.entries(patch).some(
    ([field, value]) => value !== undefined && field !== 'tags' && field !== 'duaCategory',
  );
}

/** A stored entry, as the edit needs it (validator-enforced shapes). */
interface StoredEntry {
  readonly _id: UUID;
  readonly kind: Kind;
  readonly status: 'draft' | 'verified' | 'retired';
  readonly arabic: string;
  readonly transliteration: LocaleTexts;
  readonly translation: LocaleTexts & { readonly en: string };
  readonly reference: string;
  readonly source_name: string;
  readonly source_license: string;
  readonly tags: readonly string[];
  readonly dua_category?: LibraryEntryInput['duaCategory'];
  readonly repeat?: number;
  readonly occasions?: LibraryEntryInput['occasions'];
}

async function loadEntry(ctx: TxContext, id: UUID): Promise<StoredEntry> {
  const doc = await scoped(ctx, 'content_library').findOne({ _id: id });
  if (!doc) throw new StateError('LIBRARY_ENTRY_NOT_FOUND');
  return doc as unknown as StoredEntry; // validator-enforced document shape (02 content_library)
}

/**
 * Edits a draft or verified entry. A change to what the entry says sends a verified entry back to `draft` (clearing
 * `verified_by` / `verified_at`); tags and the dua category keep the status. `search_text` is recomputed. Changing what
 * the entry says needs a step-up within the last 5 minutes, for a draft too ({@link libraryPatchNeedsStepUp}).
 *
 * @returns the changed database fields and whether the entry went back to draft.
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED, LIBRARY_ENTRY_NOT_FOUND, INVALID_TRANSITION (retired), NOTHING_TO_UPDATE,
 *   LIBRARY_FIELD_NOT_FOR_KIND, LIBRARY_DUPLICATE (the new reference is taken).
 */
export async function updateLibraryEntry(
  handle: DbHandle,
  scope: Scope,
  input: { id: UUID; patch: LibraryPatch; requestId?: string; now?: Date },
): Promise<{ fields: readonly string[]; backToDraft: boolean }> {
  const p = input.patch;
  requireSuper(scope, { stepUp: libraryPatchNeedsStepUp(p), ...(input.now ? { now: input.now } : {}) });
  const set: Record<string, unknown> = {
    ...(p.arabic === undefined ? {} : { arabic: p.arabic }),
    ...(p.transliteration === undefined ? {} : { transliteration: present(p.transliteration) }),
    ...(p.translation === undefined ? {} : { translation: present(p.translation) }),
    ...(p.reference === undefined ? {} : { reference: p.reference }),
    ...(p.sourceName === undefined ? {} : { source_name: p.sourceName }),
    ...(p.sourceLicense === undefined ? {} : { source_license: p.sourceLicense }),
    ...(p.tags === undefined ? {} : { tags: [...p.tags] }),
    ...(p.duaCategory === undefined || p.duaCategory === null ? {} : { dua_category: p.duaCategory }),
    ...(p.repeat === undefined || p.repeat === null ? {} : { repeat: p.repeat }),
    ...(p.occasions === undefined || p.occasions === null ? {} : { occasions: [...p.occasions] }),
  };
  const unset = Object.fromEntries(
    (
      [
        ['dua_category', p.duaCategory],
        ['repeat', p.repeat],
        ['occasions', p.occasions],
      ] as const
    ).flatMap(([field, value]) => (value === null ? [[field, '']] : [])),
  );
  const fields = [...Object.keys(set), ...Object.keys(unset)];
  if (fields.length === 0) throw new StateError('NOTHING_TO_UPDATE');
  const now = input.now ?? new Date();
  let backToDraft = false;
  await withTransaction(handle, scope, async (ctx) => {
    const current = await loadEntry(ctx, input.id);
    if (current.status === 'retired') throw new StateError('INVALID_TRANSITION');
    assertKindFields({
      kind: current.kind,
      ...(p.duaCategory ? { duaCategory: p.duaCategory } : {}),
      ...(p.repeat ? { repeat: p.repeat } : {}),
      ...(p.occasions ? { occasions: p.occasions } : {}),
    });
    backToDraft = current.status === 'verified' && fields.some((field) => CONTENT_FIELDS.has(field));
    const next: LibraryEntryInput = {
      kind: current.kind,
      arabic: p.arabic ?? current.arabic,
      transliteration: p.transliteration ?? current.transliteration,
      translation: p.translation ?? current.translation,
      reference: p.reference ?? current.reference,
      sourceName: p.sourceName ?? current.source_name,
      sourceLicense: p.sourceLicense ?? current.source_license,
      tags: p.tags ?? current.tags,
    };
    try {
      await scoped(ctx, 'content_library').updateOne(
        { _id: input.id },
        {
          $set: {
            ...set,
            search_text: searchTextOf(next),
            ...(backToDraft ? { status: 'draft' } : {}),
            updated_at: now,
          },
          ...(Object.keys(unset).length > 0 || backToDraft
            ? { $unset: { ...unset, ...(backToDraft ? { verified_by: '', verified_at: '' } : {}) } }
            : {}),
        },
      );
    } catch (error) {
      if (isDuplicateKey(error)) throw new StateError('LIBRARY_DUPLICATE');
      throw error;
    }
    if (backToDraft) await bumpMasjidsUsing(ctx, input.id);
    await writeAudit(ctx, {
      action: 'library.update',
      targetType: 'library_entry',
      targetId: idText(input.id),
      meta: { fields, back_to_draft: backToDraft },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
  });
  return { fields, backToDraft };
}

/**
 * ★ Verifies a draft entry: from now on admins may pick it and musallis see it (`v_pub_library`).
 *
 * @param input.verifiedBy - the scholar or reviewer who checked it against its source (05 §9).
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED, LIBRARY_ENTRY_NOT_FOUND, INVALID_TRANSITION (not a draft).
 */
export async function verifyLibraryEntry(
  handle: DbHandle,
  scope: Scope,
  input: { id: UUID; verifiedBy: string; requestId?: string; now?: Date },
): Promise<void> {
  requireSuper(scope, { stepUp: true, ...(input.now ? { now: input.now } : {}) });
  const now = input.now ?? new Date();
  await withTransaction(handle, scope, async (ctx) => {
    if ((await loadEntry(ctx, input.id)).status !== 'draft') throw new StateError('INVALID_TRANSITION');
    await scoped(ctx, 'content_library').updateOne(
      { _id: input.id, status: 'draft' },
      { $set: { status: 'verified', verified_by: input.verifiedBy, verified_at: now, updated_at: now } },
    );
    // Back from draft: masjids that kept it in their adhkar set or Ruqyah list show it again.
    await bumpMasjidsUsing(ctx, input.id);
    await writeAudit(ctx, {
      action: 'library.verify',
      targetType: 'library_entry',
      targetId: idText(input.id),
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
  });
}

/** One import file as C8 shows it: when, how many, and how far its review is (demo plan D2, DECISIONS #196). */
export interface LibraryBatch {
  readonly batchId: UUID;
  readonly importedAt: Date;
  readonly entries: number;
  readonly draft: number;
  readonly verified: number;
  readonly retired: number;
}

/**
 * Every import batch, newest first — from the `library.import` audit entries (one per import), with live status counts.
 *
 * @throws StateError FORBIDDEN (not super).
 */
export async function listLibraryBatches(handle: DbHandle, scope: Scope): Promise<LibraryBatch[]> {
  requireSuper(scope);
  const db = await handle.db();
  const imports = await scoped({ scope, db }, 'audit_log').find(
    { action: 'library.import' },
    { sort: { at: -1 }, limit: 200 },
  );
  const library = scoped({ scope, db }, 'content_library');
  const batches: LibraryBatch[] = [];
  for (const doc of imports) {
    const batchId = parseId(typeof doc['target_id'] === 'string' ? doc['target_id'] : '');
    const at: unknown = doc['at'];
    if (!batchId || !(at instanceof Date)) continue;
    const [draft, verified, retired] = await Promise.all(
      LIBRARY_STATUS.map((status) => library.count({ import_batch_id: batchId, status })),
    );
    batches.push({
      batchId,
      importedAt: at,
      entries: (draft ?? 0) + (verified ?? 0) + (retired ?? 0),
      draft: draft ?? 0,
      verified: verified ?? 0,
      retired: retired ?? 0,
    });
  }
  return batches;
}

/**
 * ★ Verifies every draft entry of one import batch with the reviewer's name (the scholar who checked the review pack
 * against the sources, 05 §9) — one transaction, one `library.verify_batch` audit entry. Entries already verified or
 * retired are left alone.
 *
 * @returns how many entries were verified.
 * @throws StateError FORBIDDEN, STEP_UP_REQUIRED, LIBRARY_BATCH_NOT_FOUND (no draft or verified entry has this batch).
 */
export async function verifyLibraryBatch(
  handle: DbHandle,
  scope: Scope,
  input: { batchId: UUID; verifiedBy: string; requestId?: string; now?: Date },
): Promise<{ verified: number }> {
  requireSuper(scope, { stepUp: true, ...(input.now ? { now: input.now } : {}) });
  const now = input.now ?? new Date();
  return withTransaction(handle, scope, async (ctx) => {
    const library = scoped(ctx, 'content_library');
    if ((await library.count({ import_batch_id: input.batchId })) === 0) {
      throw new StateError('LIBRARY_BATCH_NOT_FOUND');
    }
    // Entries verified before and sent back to draft by an edit may be quoted by masjids: their versions are bumped.
    const reverified = await library.find({
      import_batch_id: input.batchId,
      status: 'draft',
      verified_at: { $exists: true },
    });
    const verified = await library.updateMany(
      { import_batch_id: input.batchId, status: 'draft' },
      { $set: { status: 'verified', verified_by: input.verifiedBy, verified_at: now, updated_at: now } },
    );
    for (const doc of reverified) {
      const id: unknown = doc['_id'];
      if (id instanceof UUID) await bumpMasjidsUsing(ctx, id);
    }
    await writeAudit(ctx, {
      action: 'library.verify_batch',
      targetType: 'library_batch',
      targetId: idText(input.batchId),
      meta: { batch: idText(input.batchId), entries: verified },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
    return { verified };
  });
}

/**
 * F55 (DECISIONS #133): an entry that stops or starts being verified changes what the masjids using it show — their
 * adhkar set (bundle), Ruqyah list and hadith / dua posts (feeds) — and those are cached per content version. Bumps the
 * version of every masjid that uses the entry, in the caller's transaction, so followers refetch at their next poll.
 *
 * @returns how many masjids were bumped.
 */
async function bumpMasjidsUsing(ctx: TxContext, libraryId: UUID): Promise<number> {
  const masjids = new Map<string, UUID>();
  const add = (id: unknown) => {
    if (id instanceof UUID) masjids.set(idText(id), id);
  };
  for (const doc of await scoped(ctx, 'masjids').find({ 'adhkar.library_ids': libraryId })) add(doc['_id']);
  for (const doc of await scoped(ctx, 'ruqyah_entries').find({ library_id: libraryId, status: 'active' })) {
    add(doc['masjid_id']);
  }
  // Rare (a Super Admin action) and bounded by the posts that quote this entry: no index of its own.
  const items = await scoped(ctx, 'items').find({
    status: 'published',
    $or: [{ 'daily.library_id': libraryId }, { 'dua.library_id': libraryId }],
  });
  for (const doc of items) add(doc['masjid_id']);
  for (const id of masjids.values()) await bumpMasjidVersion(ctx, id);
  return masjids.size;
}

/**
 * Retires a draft or verified entry (final): admins can no longer pick it and the public view hides it.
 *
 * @throws StateError FORBIDDEN, LIBRARY_ENTRY_NOT_FOUND, INVALID_TRANSITION (already retired).
 */
export async function retireLibraryEntry(
  handle: DbHandle,
  scope: Scope,
  input: { id: UUID; requestId?: string; now?: Date },
): Promise<void> {
  requireSuper(scope);
  const now = input.now ?? new Date();
  await withTransaction(handle, scope, async (ctx) => {
    const current = await loadEntry(ctx, input.id);
    if (current.status === 'retired') throw new StateError('INVALID_TRANSITION');
    await scoped(ctx, 'content_library').updateOne({ _id: input.id }, { $set: { status: 'retired', updated_at: now } });
    if (current.status === 'verified') await bumpMasjidsUsing(ctx, input.id);
    await writeAudit(ctx, {
      action: 'library.retire',
      targetType: 'library_entry',
      targetId: idText(input.id),
      meta: { from: current.status },
      ...(input.requestId ? { requestId: input.requestId } : {}),
    });
  });
}

/** `verified_by` of entries switched on for the staging demo without a scholar's review (DECISIONS #203, O63). */
export const DEMO_LIBRARY_VERIFIER = 'Demo only — scholar review pending (O63)';

/**
 * Staging / local demo only (DECISIONS #203, owner 17 Dec 2026): imports the entries of the bundled library files that
 * are not in the library yet, and switches every still-`draft` entry of those sources on, marked
 * {@link DEMO_LIBRARY_VERIFIER} so nobody mistakes it for a scholar's verification. Never in production: the caller
 * (the demo job) refuses to run there, and production imports go through C8 and O63. Idempotent.
 *
 * @returns how many entries were inserted and how many were switched on (both 0 on a repeat run).
 * @throws StateError FORBIDDEN outside the system scope; LIBRARY_FIELD_NOT_FOR_KIND for a malformed entry.
 */
export async function enableDemoLibrary(
  handle: DbHandle,
  scope: Scope,
  input: { entries: readonly LibraryEntryInput[]; now: Date },
): Promise<{ inserted: number; enabled: number }> {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
  for (const entry of input.entries) assertKindFields(entry);
  const sources = [...new Set(input.entries.map((entry) => entry.sourceName))];
  const seen = new Set<string>();
  const batchId = newId();
  let inserted = 0;
  let enabled = 0;
  // One transaction per chunk (DECISIONS #214): the whole library (~9,000 entries) in one would outlive MongoDB's
  // 60-second transaction limit. A chunk is all or nothing; a run cut short is finished by the next (keys skip).
  for (let start = 0; start < input.entries.length; start += DEMO_CHUNK) {
    const chunk = input.entries.slice(start, start + DEMO_CHUNK);
    const result = await withTransaction(handle, scope, async (ctx) => {
      const existing = await existingKeys(ctx, chunk);
      const fresh = chunk.filter((entry) => {
        const key = libraryKey(entry);
        if (existing.has(key) || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (fresh.length > 0) {
        await insertLibraryEntries(ctx, fresh, batchId, input.now);
        await writeAudit(ctx, {
          action: 'library.import',
          targetType: 'library_batch',
          targetId: idText(batchId),
          meta: { batch: idText(batchId), entries: fresh.length },
        });
      }
      return {
        inserted: fresh.length,
        enabled: await enableDrafts(ctx, { status: 'draft', import_batch_id: batchId }),
      };
    });
    inserted += result.inserted;
    enabled += result.enabled;
  }
  // Drafts of these sources from earlier imports (a run before this one, or one made through C8).
  enabled += await withTransaction(handle, scope, (ctx) =>
    enableDrafts(ctx, { status: 'draft', source_name: { $in: sources } }),
  );
  return { inserted, enabled };

  /** Switches drafts on with the demo marker; one audit entry when any. */
  async function enableDrafts(ctx: TxContext, filter: Record<string, unknown>): Promise<number> {
    const count = await scoped(ctx, 'content_library').updateMany(filter, {
      $set: { status: 'verified', verified_by: DEMO_LIBRARY_VERIFIER, verified_at: input.now, updated_at: input.now },
    });
    if (count > 0) {
      await writeAudit(ctx, { action: 'library.demo_enable', targetType: 'library', meta: { entries: count } });
    }
    return count;
  }
}

/**
 * Staging / local demo only (DECISIONS #214, owner 20 Dec 2026: "don't increase it that much"): retires entries the
 * demo switched on ({@link DEMO_LIBRARY_VERIFIER}) that the bundled files no longer hold — unless a post, a dua
 * request, a masjid's adhkar list or a Ruqyah entry uses them. A scholar-verified entry is never touched.
 *
 * @returns how many entries were retired (0 on a repeat run).
 * @throws StateError FORBIDDEN outside the system scope.
 */
export async function retireDemoLibraryExtras(
  handle: DbHandle,
  scope: Scope,
  input: { keep: readonly LibraryKey[]; now: Date },
): Promise<number> {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
  const db = await handle.db();
  const keep = new Set(input.keep.map(libraryKey));
  const candidates = (
    await scoped({ scope, db }, 'content_library').find({ status: 'verified', verified_by: DEMO_LIBRARY_VERIFIER })
  ).filter((doc) => !keep.has(`${String(doc['kind'])}|${String(doc['reference'])}`)); // libraryKey's format
  if (candidates.length === 0) return 0;
  const used = new Set<string>();
  const note = (value: unknown) => {
    if (value instanceof UUID) used.add(idText(value));
  };
  for (const item of await scoped({ scope, db }, 'items').find({
    $or: [{ 'daily.library_id': { $exists: true } }, { 'dua.library_id': { $exists: true } }],
  })) {
    note(fieldOf(item['daily'], 'library_id'));
    note(fieldOf(item['dua'], 'library_id'));
  }
  for (const masjid of await scoped({ scope, db }, 'masjids').find({ 'adhkar.library_ids.0': { $exists: true } })) {
    const ids: unknown = fieldOf(masjid['adhkar'], 'library_ids');
    if (Array.isArray(ids)) for (const id of ids) note(id);
  }
  for (const entry of await scoped({ scope, db }, 'ruqyah_entries').find({ library_id: { $exists: true } })) {
    note(entry['library_id']);
  }
  const ids: UUID[] = [];
  for (const doc of candidates) {
    const id: unknown = doc['_id'];
    if (id instanceof UUID && !used.has(idText(id))) ids.push(id);
  }
  let retired = 0;
  for (let start = 0; start < ids.length; start += DEMO_CHUNK) {
    const chunk = ids.slice(start, start + DEMO_CHUNK);
    retired += await withTransaction(handle, scope, async (ctx) => {
      const count = await scoped(ctx, 'content_library').updateMany(
        { _id: { $in: chunk }, status: 'verified', verified_by: DEMO_LIBRARY_VERIFIER },
        { $set: { status: 'retired', updated_at: input.now } },
      );
      if (count > 0) {
        await writeAudit(ctx, { action: 'library.demo_retire', targetType: 'library', meta: { entries: count } });
      }
      return count;
    });
  }
  return retired;
}

/** `value[name]` when `value` is an object. */
function fieldOf(value: unknown, name: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  const found: unknown = Object.getOwnPropertyDescriptor(value, name)?.value;
  return found;
}

/** Entries per transaction for {@link enableDemoLibrary} and {@link refreshLibrarySearchText}. */
const DEMO_CHUNK = 500;

/**
 * Rewrites `search_text` of entries normalized before letter folding (DECISIONS #214: ٱ ة ى ی ے ک ہ ھ, other digits,
 * the nukta), so typed searches find them. Run by the worker at start; once done, finding none costs one scan that
 * returns nothing. System scope only — it writes no audit entry (the text a reader sees does not change).
 *
 * @returns how many entries were rewritten.
 * @throws StateError FORBIDDEN outside the system scope.
 */
export async function refreshLibrarySearchText(handle: DbHandle, scope: Scope): Promise<number> {
  if (scope.kind !== 'system') throw new StateError('FORBIDDEN');
  // MongoDB's PCRE spells a code point \x{…}, not \u….
  const stale = { search_text: { $regex: UNFOLDED.source.replace(/\\u([0-9A-Fa-f]{4})/g, '\\x{$1}') } };
  let rewritten = 0;
  for (;;) {
    const docs = await scoped({ scope, db: await handle.db() }, 'content_library').find(stale, {
      sort: { _id: 1 },
      limit: DEMO_CHUNK,
    });
    if (docs.length === 0) return rewritten;
    let changed = 0;
    await withTransaction(handle, scope, async (ctx) => {
      const library = scoped(ctx, 'content_library');
      for (const doc of docs) {
        const text = librarySearchText({
          arabic: typeof doc['arabic'] === 'string' ? doc['arabic'] : '',
          transliteration: localeTexts(doc['transliteration']),
          translation: localeTexts(doc['translation']),
          reference: typeof doc['reference'] === 'string' ? doc['reference'] : '',
          tags: Array.isArray(doc['tags']) ? doc['tags'].filter((tag) => typeof tag === 'string') : [],
        });
        changed += await library.updateOne({ _id: doc['_id'] }, { $set: { search_text: text } });
      }
    });
    rewritten += changed;
    // Text that still holds such a character after folding cannot happen; stop rather than loop if it ever did.
    if (changed === 0) return rewritten;
  }
}

/** The `{ en?, hi?, ur?, te? }` text map of a stored entry. */
function localeTexts(value: unknown): Partial<Record<'en' | 'hi' | 'ur' | 'te', string>> {
  if (typeof value !== 'object' || value === null) return {};
  const out: Partial<Record<'en' | 'hi' | 'ur' | 'te', string>> = {};
  for (const locale of ['en', 'hi', 'ur', 'te'] as const) {
    const text: unknown = (value as Record<string, unknown>)[locale];
    if (typeof text === 'string') out[locale] = text;
  }
  return out;
}
