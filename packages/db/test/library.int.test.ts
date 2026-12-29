// PHASE_03 T3.4 data layer against a migrated MongoDB (DECISIONS #106, #108): Content Library import (★, all or
// nothing, draft), edits (content edits send a verified entry back to draft), verify, retire, duplicates, audit, and
// what admins may see (verified only). Religious text: the 10 §5 placeholders only.
import { Long, type UUID } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '../migrations/index.ts';
import { createDbHandle, type DbHandle } from '../src/client.ts';
import { StateError } from '../src/effects.ts';
import { runMigrations } from '../src/migrate/index.ts';
import {
  getLibraryEntry,
  getLibraryEntryForSuper,
  listLibraryForAdmin,
  listLibraryForSuper,
  suggestLibraryEntry,
} from '../src/repos/index.ts';
import { adminScope, superScope, systemScope } from '../src/scope.ts';
import { scoped } from '../src/scoped.ts';
import {
  DEMO_LIBRARY_VERIFIER,
  enableDemoLibrary,
  findLibraryDuplicates,
  importLibraryEntries,
  type LibraryEntryInput,
  libraryKey,
  type LibraryPatch,
  listLibraryBatches,
  refreshLibrarySearchText,
  retireDemoLibraryExtras,
  retireLibraryEntry,
  updateLibraryEntry,
  verifyLibraryBatch,
  verifyLibraryEntry,
} from '../src/state/index.ts';
import { createTestDatabase, type TestDatabase, testMongoUri } from '../src/testing/index.ts';
import { newId } from '../src/values.ts';

let test: TestDatabase | undefined;
let handle: DbHandle | undefined;
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const h = () => {
  if (!handle) throw new Error('no handle');
  return handle;
};
type Raw = { _id: UUID } & Record<string, unknown>;
const raw = (name: string) => t().db.collection<Raw>(name);
const SUPER_ID = newId();
const fresh = () => superScope(SUPER_ID, new Date());
const anAdmin = () => adminScope({ adminId: newId(), masjids: [{ id: newId(), role: 'owner' }] });
const stale = () => superScope(SUPER_ID);
const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    if (error instanceof StateError) return error.code;
    throw error;
  }
};

let counter = 0;
const entry = (over: Partial<LibraryEntryInput> = {}): LibraryEntryInput => {
  counter += 1;
  return {
    kind: 'hadith',
    arabic: 'نَصٌّ تجريبي للعرض فقط',
    transliteration: { en: 'Sample transliteration — DEV ONLY' },
    translation: {
      en: 'Sample translation text for development. Not a real hadith.',
      hi: 'विकास के लिए नमूना अनुवाद। यह वास्तविक हदीस नहीं है।',
    },
    reference: `DEV-SAMPLE-${String(counter).padStart(3, '0')}`,
    sourceName: 'Development fixture',
    sourceLicense: 'N/A — not for production',
    tags: ['patience'],
    ...over,
  };
};
const byReference = (reference: string) => raw('content_library').findOne({ reference });
const audits = (action: string) => raw('audit_log').find({ action }).toArray();

beforeAll(async () => {
  test = await createTestDatabase('library');
  await runMigrations(t().db, MIGRATIONS);
  handle = createDbHandle({ uri: testMongoUri(), database: t().name, process: 'script', local: true });
});
afterAll(async () => {
  await handle?.close();
  await test?.dispose();
});

describe('importLibraryEntries (★, all or nothing)', () => {
  it('imports every entry as draft with one batch id, search_text from the data layer, one audit entry', async () => {
    const rows = [entry(), entry({ kind: 'dhikr', repeat: 33, occasions: ['after_salah'], tags: [] })];
    const result = await importLibraryEntries(h(), fresh(), { entries: rows, requestId: 'req-import' });
    expect(result.imported).toBe(2);
    const first = await byReference(rows[0]?.reference ?? '');
    expect(first).toMatchObject({
      status: 'draft',
      import_batch_id: result.batchId,
      source_name: 'Development fixture',
    });
    expect(String(first?.['search_text'])).toContain('نص'); // harakat removed
    expect(String(first?.['search_text'])).toContain('patience');
    expect(await byReference(rows[1]?.reference ?? '')).toMatchObject({ repeat: 33, occasions: ['after_salah'] });
    const [audit] = (await audits('library.import')).filter((row) => row['request_id'] === 'req-import');
    expect(audit).toMatchObject({ actor_type: 'super_admin', meta: { entries: 2 } });
  });

  it('needs a fresh step-up and the Super Admin', async () => {
    expect(await code(importLibraryEntries(h(), stale(), { entries: [entry()] }))).toBe('STEP_UP_REQUIRED');
    const admin = anAdmin();
    expect(await code(importLibraryEntries(h(), admin, { entries: [entry()] }))).toBe('FORBIDDEN');
  });

  it('a duplicate in the file or in the library (any status) writes nothing', async () => {
    const existing = entry();
    await importLibraryEntries(h(), fresh(), { entries: [existing] });
    const before = await raw('content_library').countDocuments();
    const fresh1 = entry();
    expect(await code(importLibraryEntries(h(), fresh(), { entries: [fresh1, { ...existing }] }))).toBe(
      'LIBRARY_DUPLICATE',
    );
    expect(await code(importLibraryEntries(h(), fresh(), { entries: [fresh1, { ...fresh1 }] }))).toBe(
      'LIBRARY_DUPLICATE',
    );
    expect(await raw('content_library').countDocuments()).toBe(before);
    expect(await byReference(fresh1.reference)).toBeNull();
    // The same reference under another kind is a different entry.
    expect(await code(importLibraryEntries(h(), fresh(), { entries: [{ ...existing, kind: 'ayah' }] }))).toBe('ok');
  });

  it('kind-specific fields on the wrong kind are refused', async () => {
    expect(await code(importLibraryEntries(h(), fresh(), { entries: [entry({ repeat: 3 })] }))).toBe(
      'LIBRARY_FIELD_NOT_FOR_KIND',
    );
    expect(await code(importLibraryEntries(h(), fresh(), { entries: [entry({ duaCategory: 'illness' })] }))).toBe(
      'LIBRARY_FIELD_NOT_FOR_KIND',
    );
  });

  it('findLibraryDuplicates reports existing keys of any status (dry run)', async () => {
    const kept = entry();
    await importLibraryEntries(h(), fresh(), { entries: [kept] });
    const found = await findLibraryDuplicates(h(), stale(), [kept, entry()]);
    expect([...found]).toEqual([libraryKey(kept)]);
    expect(await code(findLibraryDuplicates(h(), anAdmin(), [kept]))).toBe('FORBIDDEN');
  });
});

describe('verify, edit, retire (DECISIONS #108)', () => {
  const imported = async (over: Partial<LibraryEntryInput> = {}) => {
    const row = entry(over);
    await importLibraryEntries(h(), fresh(), { entries: [row] });
    const doc = await byReference(row.reference);
    if (!doc) throw new Error('not imported');
    return doc._id;
  };

  it('verify: draft → verified with the verifier and time; only drafts; admins and musallis see verified only', async () => {
    const id = await imported();
    expect(await getLibraryEntry(h(), id)).toBeNull(); // draft is not public
    const adminSees = async () => scoped({ scope: anAdmin(), db: t().db }, 'content_library').findOne({ _id: id });
    expect(await adminSees()).toBeNull();
    const at = new Date('2026-10-28T10:00:00Z');
    await verifyLibraryEntry(h(), superScope(SUPER_ID, at), { id, verifiedBy: 'Test Reviewer', now: at });
    expect(await raw('content_library').findOne({ _id: id })).toMatchObject({
      status: 'verified',
      verified_by: 'Test Reviewer',
      verified_at: at,
    });
    expect((await getLibraryEntry(h(), id))?.reference).toMatch(/^DEV-SAMPLE-/);
    const seen = await adminSees();
    expect(seen?.['status']).toBe('verified');
    expect(seen).not.toHaveProperty('search_text'); // hidden from admins
    expect(await code(verifyLibraryEntry(h(), fresh(), { id, verifiedBy: 'Test Reviewer' }))).toBe(
      'INVALID_TRANSITION',
    );
    expect(await audits('library.verify')).toHaveLength(1);
  });

  it('a content edit sends a verified entry back to draft; a tag edit keeps it verified; search_text follows', async () => {
    const id = await imported();
    await verifyLibraryEntry(h(), fresh(), { id, verifiedBy: 'Test Reviewer' });
    const tags = await updateLibraryEntry(h(), stale(), { id, patch: { tags: ['sabr', 'patience'] } });
    expect(tags).toEqual({ fields: ['tags'], backToDraft: false });
    const tagged = await raw('content_library').findOne({ _id: id });
    expect(tagged).toMatchObject({ status: 'verified', verified_by: 'Test Reviewer' });
    expect(String(tagged?.['search_text'])).toContain('sabr');

    const text = await updateLibraryEntry(h(), fresh(), {
      id,
      patch: { translation: { en: 'Sample corrected translation text for development.' } },
    });
    expect(text.backToDraft).toBe(true);
    const edited = await raw('content_library').findOne({ _id: id });
    expect(edited).toMatchObject({ status: 'draft' });
    expect(edited).not.toHaveProperty('verified_by');
    expect(edited).not.toHaveProperty('verified_at');
    expect(String(edited?.['search_text'])).toContain('corrected');
    expect(await getLibraryEntry(h(), id)).toBeNull();
    const [audit] = (await audits('library.update')).filter((row) => row['target_id'] === id.toHexString(true));
    expect(audit).toBeDefined();
  });

  it('★ (DECISIONS #266): verifying, and changing what an entry says, also of a draft; tags and category are free', async () => {
    const id = await imported({ kind: 'dhikr', repeat: 3 });
    const old = superScope(SUPER_ID, new Date(Date.now() - 6 * 60_000));
    const before = await raw('content_library').findOne({ _id: id });
    for (const scope of [stale(), old]) {
      expect(await code(verifyLibraryEntry(h(), scope, { id, verifiedBy: 'Test Reviewer' }))).toBe('STEP_UP_REQUIRED');
      const patches: LibraryPatch[] = [
        { arabic: 'نَصٌّ تجريبي للعرض فقط' },
        { transliteration: { en: 'Sample' } },
        { translation: { en: 'Sample' } },
        { reference: 'DEV-SAMPLE-STEP-UP' },
        { sourceName: 'Sample' },
        { sourceLicense: 'Sample' },
        { repeat: null },
        { occasions: ['morning'] },
        { tags: ['sabr'], repeat: 33 },
      ];
      for (const patch of patches) {
        expect(await code(updateLibraryEntry(h(), scope, { id, patch })), JSON.stringify(patch)).toBe(
          'STEP_UP_REQUIRED',
        );
      }
    }
    expect(await raw('content_library').findOne({ _id: id })).toEqual(before);
    expect(await code(updateLibraryEntry(h(), stale(), { id, patch: { tags: ['sabr'] } }))).toBe('ok');
    const dua = await imported({ kind: 'dua' });
    expect(await code(updateLibraryEntry(h(), stale(), { id: dua, patch: { duaCategory: 'other' } }))).toBe('ok');
  });

  it('null clears an optional field; wrong-kind fields, empty patches and taken references are refused', async () => {
    const dua = await imported({ kind: 'dua', duaCategory: 'illness' });
    await updateLibraryEntry(h(), stale(), { id: dua, patch: { duaCategory: null } });
    expect(await raw('content_library').findOne({ _id: dua })).not.toHaveProperty('dua_category');
    expect(await code(updateLibraryEntry(h(), fresh(), { id: dua, patch: { repeat: 3 } }))).toBe(
      'LIBRARY_FIELD_NOT_FOR_KIND',
    );
    expect(await code(updateLibraryEntry(h(), stale(), { id: dua, patch: {} }))).toBe('NOTHING_TO_UPDATE');
    const other = entry({ kind: 'dua' });
    await importLibraryEntries(h(), fresh(), { entries: [other] });
    expect(await code(updateLibraryEntry(h(), fresh(), { id: dua, patch: { reference: other.reference } }))).toBe(
      'LIBRARY_DUPLICATE',
    );
    expect(await code(updateLibraryEntry(h(), stale(), { id: newId(), patch: { tags: [] } }))).toBe(
      'LIBRARY_ENTRY_NOT_FOUND',
    );
  });

  it('retire: draft or verified → retired (final, read-only, not public)', async () => {
    const id = await imported();
    await verifyLibraryEntry(h(), fresh(), { id, verifiedBy: 'Test Reviewer' });
    await retireLibraryEntry(h(), stale(), { id });
    expect(await raw('content_library').findOne({ _id: id })).toMatchObject({ status: 'retired' });
    expect(await getLibraryEntry(h(), id)).toBeNull();
    expect(await code(retireLibraryEntry(h(), stale(), { id }))).toBe('INVALID_TRANSITION');
    expect(await code(updateLibraryEntry(h(), stale(), { id, patch: { tags: [] } }))).toBe('INVALID_TRANSITION');
    expect(await code(verifyLibraryEntry(h(), fresh(), { id, verifiedBy: 'Test Reviewer' }))).toBe(
      'INVALID_TRANSITION',
    );
    const [audit] = (await audits('library.retire')).filter((row) => row['target_id'] === id.toHexString(true));
    expect(audit).toMatchObject({ meta: { from: 'verified' } });
  });

  it('every function is Super Admin only', async () => {
    const id = await imported();
    const admin = anAdmin();
    expect(await code(verifyLibraryEntry(h(), admin, { id, verifiedBy: 'Test Reviewer' }))).toBe('FORBIDDEN');
    expect(await code(updateLibraryEntry(h(), admin, { id, patch: { tags: [] } }))).toBe('FORBIDDEN');
    expect(await code(retireLibraryEntry(h(), admin, { id }))).toBe('FORBIDDEN');
  });
});

describe('import batches: list, review list per batch, ★ verify batch (demo plan D2, DECISIONS #196)', () => {
  it('lists batches newest first with live counts; the review list filters by batch', async () => {
    const first = await importLibraryEntries(h(), fresh(), { entries: [entry(), entry()] });
    const second = await importLibraryEntries(h(), fresh(), { entries: [entry(), entry(), entry()] });
    const one = await byReference(`DEV-SAMPLE-${String(counter).padStart(3, '0')}`);
    if (!one) throw new Error('not imported');
    await verifyLibraryEntry(h(), fresh(), { id: one._id, verifiedBy: 'Test Reviewer' });
    const batches = await listLibraryBatches(h(), stale());
    const mine = batches.filter((batch) => [first.batchId, second.batchId].some((id) => id.equals(batch.batchId)));
    expect(mine.map((batch) => batch.batchId.toHexString())).toEqual([
      second.batchId.toHexString(),
      first.batchId.toHexString(),
    ]);
    expect(mine[0]).toMatchObject({ entries: 3, draft: 2, verified: 1, retired: 0 });
    expect(mine[1]).toMatchObject({ entries: 2, draft: 2, verified: 0, retired: 0 });
    const page = await listLibraryForSuper(h(), stale(), { batch: second.batchId });
    expect(page.rows).toHaveLength(3);
  });

  it('verifies every draft of the batch with the reviewer — one audit entry; other batches untouched', async () => {
    const target = await importLibraryEntries(h(), fresh(), { entries: [entry(), entry(), entry()] });
    const other = await importLibraryEntries(h(), fresh(), { entries: [entry()] });
    const retiredOne = await raw('content_library').findOne({ import_batch_id: target.batchId });
    if (!retiredOne) throw new Error('not imported');
    await retireLibraryEntry(h(), stale(), { id: retiredOne._id });
    const result = await verifyLibraryBatch(h(), fresh(), {
      batchId: target.batchId,
      verifiedBy: 'Test Reviewer',
      requestId: 'req-batch',
    });
    expect(result).toEqual({ verified: 2 });
    const docs = await raw('content_library').find({ import_batch_id: target.batchId }).toArray();
    expect(docs.map((doc) => doc['status']).sort()).toEqual(['retired', 'verified', 'verified']);
    expect(
      docs.filter((doc) => doc['status'] === 'verified').every((doc) => doc['verified_by'] === 'Test Reviewer'),
    ).toBe(true);
    expect(await raw('content_library').findOne({ import_batch_id: other.batchId })).toMatchObject({ status: 'draft' });
    const audit = await audits('library.verify_batch');
    expect(audit.at(-1)).toMatchObject({ target_id: target.batchId.toHexString(true), meta: { entries: 2 } });
  });

  it('needs a fresh step-up and the Super Admin; an unknown batch is refused', async () => {
    const batch = await importLibraryEntries(h(), fresh(), { entries: [entry()] });
    const input = { batchId: batch.batchId, verifiedBy: 'Test Reviewer' };
    expect(await code(verifyLibraryBatch(h(), stale(), input))).toBe('STEP_UP_REQUIRED');
    expect(await code(verifyLibraryBatch(h(), anAdmin(), input))).toBe('FORBIDDEN');
    expect(await code(listLibraryBatches(h(), anAdmin()))).toBe('FORBIDDEN');
    expect(await code(verifyLibraryBatch(h(), fresh(), { ...input, batchId: newId() }))).toBe(
      'LIBRARY_BATCH_NOT_FOUND',
    );
    expect(await raw('content_library').findOne({ import_batch_id: batch.batchId })).toMatchObject({ status: 'draft' });
  });
});

describe('library reads (C8 review list; admin browse, search and suggestion)', () => {
  const MASJID = newId();
  const ownAdmin = () => adminScope({ adminId: newId(), masjids: [{ id: MASJID, role: 'owner' }] });
  let setUps = 0;
  /** Each test imports its own entries; `tag` is unique to them (earlier tests' entries stay in the database). */
  const setUp = async () => {
    setUps += 1;
    const tag = `shifa${String(setUps)}`;
    const rows = [
      entry({ tags: [tag], kind: 'dua', duaCategory: 'illness' }),
      entry({ tags: ['patience'] }),
      entry({ tags: ['patience'] }),
      entry({ kind: 'ayah', tags: [] }),
    ];
    await importLibraryEntries(h(), fresh(), { entries: rows });
    const ids: UUID[] = [];
    for (const row of rows) {
      const doc = await byReference(row.reference);
      if (!doc) throw new Error('not imported');
      ids.push(doc._id);
    }
    // All but the last hadith are verified.
    for (const id of [ids[0], ids[1], ids[3]])
      if (id) await verifyLibraryEntry(h(), fresh(), { id, verifiedBy: 'Test Reviewer' });
    return { rows, ids, tag };
  };

  it('Super Admin: every status, filters by status / kind / category / tag; one entry in full', async () => {
    const { rows, ids, tag } = await setUp();
    const drafts = await listLibraryForSuper(h(), stale(), { status: 'draft', tag: 'patience' });
    expect(drafts.rows.map((row) => row.reference)).toContain(rows[2]?.reference);
    expect(drafts.rows.every((row) => row.status === 'draft')).toBe(true);
    const duas = await listLibraryForSuper(h(), stale(), { kind: 'dua', category: 'illness' });
    expect(duas.rows.map((row) => row.reference)).toContain(rows[0]?.reference);
    const one = ids[0] ? await getLibraryEntryForSuper(h(), stale(), ids[0]) : null;
    expect(one).toMatchObject({
      status: 'verified',
      verifiedBy: 'Test Reviewer',
      duaCategory: 'illness',
      tags: [tag],
    });
    expect(await getLibraryEntryForSuper(h(), stale(), newId())).toBeNull();
    expect(await code(listLibraryForSuper(h(), ownAdmin(), {}))).toBe('FORBIDDEN');
    expect(await code(listLibraryForSuper(h(), stale(), { cursor: 'forged' }))).toBe('INVALID_CURSOR');
  });

  it('admins see verified entries only — drafts and retired never (T3.4 acceptance)', async () => {
    const { rows, ids } = await setUp();
    if (ids[1]) await retireLibraryEntry(h(), stale(), { id: ids[1] });
    const all: string[] = [];
    let cursor: string | undefined;
    do {
      const pageOf = await listLibraryForAdmin(h(), ownAdmin(), MASJID, cursor ? { cursor } : {});
      all.push(...pageOf.rows.map((row) => row.reference));
      cursor = pageOf.next;
    } while (cursor);
    expect(all).toContain(rows[0]?.reference); // verified
    expect(all).toContain(rows[3]?.reference); // verified
    expect(all).not.toContain(rows[1]?.reference); // retired
    expect(all).not.toContain(rows[2]?.reference); // draft
    const other = adminScope({ adminId: newId(), masjids: [{ id: newId(), role: 'owner' }] });
    expect(await code(listLibraryForAdmin(h(), other, MASJID, {}))).toBe('MASJID_NOT_FOUND');
  });

  it('search: Arabic without harakat, any case, every word must match; chips by tag and category', async () => {
    const { rows, tag } = await setUp();
    const search = async (q: string) =>
      (await listLibraryForAdmin(h(), ownAdmin(), MASJID, { q })).rows.map((row) => row.reference);
    expect(await search(rows[0]?.reference.toLowerCase() ?? '')).toEqual([rows[0]?.reference]);
    expect(await search('نص')).toEqual(expect.arrayContaining([rows[0]?.reference])); // stored with harakat
    expect(await search(`${tag.toUpperCase()} development`)).toEqual([rows[0]?.reference]);
    expect(await search(`${tag} absentword`)).toEqual([]);
    const byTag = await listLibraryForAdmin(h(), ownAdmin(), MASJID, { tag, category: 'illness' });
    expect(byTag.rows.map((row) => row.reference)).toEqual([rows[0]?.reference]);
    expect(byTag.rows[0]).not.toHaveProperty('status');
  });

  it('search (DECISIONS #214): word beginnings when whole words find nothing; Quran references in number order', async () => {
    const { rows, tag } = await setUp();
    const search = async (q: string, kind?: 'ayah') =>
      (await listLibraryForAdmin(h(), ownAdmin(), MASJID, { q, ...(kind ? { kind } : {}) })).rows.map(
        (row) => row.reference,
      );
    // "shifa3" is whole-word only; its beginning "shif…" plus another word's beginning still finds the entry.
    expect(await search(`${tag.slice(0, 4)} develop`)).toEqual(expect.arrayContaining([rows[0]?.reference]));
    expect(await search(`${tag.slice(0, 4)} absentword`)).toEqual([]);
    // Placeholder text on Quran-style references — only the numbers matter here.
    const ayat = ['Quran 113:10', 'Quran 113:2', 'Quran 113:1', 'Quran 11:3'].map((reference) =>
      entry({ kind: 'ayah', tags: [], reference }),
    );
    await importLibraryEntries(h(), fresh(), { entries: ayat });
    for (const row of ayat) {
      const doc = await byReference(row.reference);
      if (doc) await verifyLibraryEntry(h(), fresh(), { id: doc._id, verifiedBy: 'Test Reviewer' });
    }
    expect(await search('surah 113')).toEqual(['Quran 113:1', 'Quran 113:2', 'Quran 113:10']);
    expect(await search('113', 'ayah')).toEqual(['Quran 113:1', 'Quran 113:2', 'Quran 113:10']);
    expect(await search('113:1')).toEqual(['Quran 113:1']);
    expect(await search('١١٣:٢')).toEqual(['Quran 113:2']); // Arabic-Indic digits
    expect(await search('Quran 11:3')).toEqual(['Quran 11:3']);
  });

  it("today's suggestion: stable for the day, a verified entry of the kind, not one published in the last 60 days", async () => {
    await setUp();
    const now = new Date('2026-10-28T06:00:00Z');
    const first = await suggestLibraryEntry(h(), ownAdmin(), MASJID, { kind: 'hadith', now });
    expect(first?.kind).toBe('hadith');
    expect(await suggestLibraryEntry(h(), ownAdmin(), MASJID, { kind: 'hadith', now })).toEqual(first);
    // Publish it as daily content today → tomorrow's suggestion is another entry.
    const published = new Date('2026-10-28T06:30:00Z');
    if (!first) throw new Error('no suggestion');
    await raw('items').insertOne({
      _id: newId(),
      public_id: 'TESTLIB00001',
      masjid_id: MASJID,
      status: 'published',
      notify: false,
      masjid_visible: true,
      published_at: published,
      published_version: Long.fromNumber(1),
      created_by: newId(),
      created_at: published,
      updated_at: published,
      type: 'daily_content',
      audience: 'everyone',
      is_important: false,
      daily: {
        library_id: (await raw('content_library').findOne({ reference: first.reference }))?._id,
        kind: 'hadith',
      },
    });
    for (let day = 1; day <= 5; day += 1) {
      const later = new Date(now.getTime() + day * 24 * 60 * 60 * 1000);
      const next = await suggestLibraryEntry(h(), ownAdmin(), MASJID, { kind: 'hadith', now: later });
      expect(next?.reference).not.toBe(first.reference);
    }
    expect(await code(suggestLibraryEntry(h(), anAdmin(), MASJID, { kind: 'ayah', now }))).toBe('MASJID_NOT_FOUND');
  });

  it('DECISIONS #254: suggests a general dua, never one for the ill or for someone who passed away', async () => {
    const now = new Date('2026-10-28T06:00:00Z');
    const suggest = (at: Date) => suggestLibraryEntry(h(), ownAdmin(), MASJID, { kind: 'dua', now: at });
    const library = raw('content_library');
    const others = await library.find({ kind: 'dua' }).toArray();
    await library.deleteMany({ kind: 'dua' });
    try {
      const [template] = await library.find({ kind: 'hadith', status: 'verified' }).limit(1).toArray();
      if (!template) throw new Error('no verified entry');
      const dua = (reference: string, category?: string) => ({
        ...template,
        _id: newId(),
        kind: 'dua',
        reference,
        ...(category ? { dua_category: category } : {}),
      });
      await library.insertMany([dua('DEV-DUA-ILL', 'illness'), dua('DEV-DUA-LATE', 'inteqal')]);
      expect(await suggest(now)).toBeNull();
      await library.insertMany([dua('DEV-DUA-PLAIN'), dua('DEV-DUA-OTHER', 'other')]);
      for (let day = 0; day < 6; day += 1) {
        const entry = await suggest(new Date(now.getTime() + day * 24 * 60 * 60 * 1000));
        expect(['DEV-DUA-PLAIN', 'DEV-DUA-OTHER']).toContain(entry?.reference);
      }
    } finally {
      await library.deleteMany({ kind: 'dua' });
      if (others.length > 0) await library.insertMany(others);
    }
  });
});

describe('DECISIONS #214: the demo import in chunks; search_text refolded', () => {
  it('imports more entries than one transaction holds, switches them on, and a repeat run adds nothing', async () => {
    const many = Array.from({ length: 1050 }, (_, index) =>
      entry({ reference: `DEV-CHUNK-${String(index).padStart(4, '0')}`, sourceName: 'Chunk fixture', tags: [] }),
    );
    const now = new Date();
    expect(await enableDemoLibrary(h(), systemScope(), { entries: many, now })).toEqual({
      inserted: 1050,
      enabled: 1050,
    });
    const docs = raw('content_library');
    expect(await docs.countDocuments({ source_name: 'Chunk fixture', verified_by: DEMO_LIBRARY_VERIFIER })).toBe(1050);
    const chunkAudits = (await audits('library.import')).filter(
      (audit) => (audit['meta'] as { entries?: number } | undefined)?.entries === 500,
    );
    expect(chunkAudits.length).toBeGreaterThanOrEqual(2); // 500 + 500 + 50
    expect(await enableDemoLibrary(h(), systemScope(), { entries: many, now })).toEqual({ inserted: 0, enabled: 0 });
    expect(await code(enableDemoLibrary(h(), stale(), { entries: [], now }))).toBe('FORBIDDEN');
  });

  it('retires demo entries no longer in the files — not one a post uses, not a scholar-verified one', async () => {
    const rows = ['DEV-SHRINK-1', 'DEV-SHRINK-2', 'DEV-SHRINK-3', 'DEV-SHRINK-4'].map((reference) =>
      entry({ reference, sourceName: 'Shrink fixture', tags: [] }),
    );
    const now = new Date();
    await enableDemoLibrary(h(), systemScope(), { entries: rows, now });
    const docs = raw('content_library');
    // DEV-SHRINK-3: a scholar verified it; DEV-SHRINK-4: today's hadith of a masjid quotes it.
    await docs.updateOne({ reference: 'DEV-SHRINK-3' }, { $set: { verified_by: 'Test Reviewer' } });
    const used = await byReference('DEV-SHRINK-4');
    await raw('items').insertOne({
      _id: newId(),
      public_id: 'TESTSHRINK01',
      masjid_id: newId(),
      status: 'published',
      notify: false,
      masjid_visible: true,
      published_at: now,
      published_version: Long.fromNumber(1),
      created_by: newId(),
      created_at: now,
      updated_at: now,
      type: 'daily_content',
      audience: 'everyone',
      is_important: false,
      daily: { library_id: used?._id, kind: 'hadith' },
    });
    const keep = rows.slice(0, 1);
    const before = await retireDemoLibraryExtras(h(), systemScope(), { keep, now });
    expect(before).toBeGreaterThanOrEqual(1); // DEV-SHRINK-2 (and other demo fixtures of earlier tests)
    const status = async (reference: string) => (await byReference(reference))?.['status'];
    expect(await status('DEV-SHRINK-1')).toBe('verified');
    expect(await status('DEV-SHRINK-2')).toBe('retired');
    expect(await status('DEV-SHRINK-3')).toBe('verified');
    expect(await status('DEV-SHRINK-4')).toBe('verified');
    expect(await audits('library.demo_retire')).not.toHaveLength(0);
    expect(await retireDemoLibraryExtras(h(), systemScope(), { keep, now })).toBe(0);
    expect(await code(retireDemoLibraryExtras(h(), stale(), { keep, now }))).toBe('FORBIDDEN');
  });

  it('rewrites only entries whose search_text predates letter folding; a second run finds none', async () => {
    // Placeholder words carrying the folded letters (CLAUDE.md §2.3).
    const old = entry({
      reference: 'DEV-FOLD-001',
      translation: { en: 'Sample translation text for development.', ur: 'نمونی کتاب' },
    });
    await importLibraryEntries(h(), fresh(), { entries: [old] });
    const docs = raw('content_library');
    await docs.updateOne({ reference: 'DEV-FOLD-001' }, { $set: { search_text: 'نمونی کتاب dev fold 001' } });
    expect(await refreshLibrarySearchText(h(), systemScope())).toBeGreaterThanOrEqual(1);
    const doc = await byReference('DEV-FOLD-001');
    expect(doc?.['search_text']).toContain('نموني كتاب');
    expect(await refreshLibrarySearchText(h(), systemScope())).toBe(0);
    expect(await code(refreshLibrarySearchText(h(), stale()))).toBe('FORBIDDEN');
  });
});
