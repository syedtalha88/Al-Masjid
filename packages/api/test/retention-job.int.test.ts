// PHASE_08 T8.7 — the `retention` job (mc_system): a dry run counts and changes nothing (summary audited as a dry
// run); a real run deletes a deleted Ruqyah entry's recording and a closed legal order's document *before* their
// records, audits counts only, and when a file cannot be deleted the record waits, the job fails and the Super Admin
// gets one `retention_failed` alert. Placeholder data only.
import { idText, newId } from '@mc/db';
import { runMigrations } from '@mc/db/migrate';
import { MIGRATIONS } from '@mc/db/migrations';
import { createTestDatabase, processUserHandle, type TestDatabase } from '@mc/db/testing';
import { ManualClock } from '@mc/shared/clock';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { processRetention, RETENTION_BUDGET_MS } from '../src/jobs/retention/run.ts';
import type { CdnPurger } from '../src/media/cdn-purge.ts';
import type { PrivateFileStore } from '../src/media/private-store.ts';
import type { MediaStore } from '../src/media/store.ts';
import type { AlertService } from '../src/queue/alerts.ts';
import { silentLogger } from './helpers.ts';

const NOW = new Date('2026-11-13T06:30:00Z');
const DAY = 24 * 60 * 60 * 1000;
const MASJID = newId();
const AUDIO = `m/${idText(MASJID)}/a/${idText(newId())}`;
const DOCUMENT = `legal/${idText(newId())}/${idText(newId())}.bin`;

let test: TestDatabase | undefined;
let asSystem: Awaited<ReturnType<typeof processUserHandle>> | undefined;
const t = () => {
  if (!test) throw new Error('no test database');
  return test;
};
const raw = (name: string) => t().db.collection<{ _id: unknown } & Record<string, unknown>>(name);

const deleted: string[] = [];
let failing = false;
const media = {
  deleteAudio: (key: string) => {
    if (failing) return Promise.reject(new Error('storage down'));
    deleted.push(key);
    return Promise.resolve();
  },
  deleteImage: (key: string) => media.deleteAudio(key),
} as unknown as MediaStore; // retention uses only these two
const purged: string[] = [];
const purger: { -readonly [Name in keyof CdnPurger]: CdnPurger[Name] } = {
  purge: (urls) => {
    purged.push(...urls);
    return Promise.resolve();
  },
  purgeTags: () => Promise.resolve(),
};
const privateFiles: PrivateFileStore = {
  put: () => Promise.resolve(),
  get: () => Promise.resolve(Buffer.alloc(0)),
  delete: (key) => {
    if (failing) return Promise.reject(new Error('storage down'));
    deleted.push(key);
    return Promise.resolve();
  },
};
const raised: string[] = [];
const alerts: AlertService = {
  raise: (input) => {
    raised.push(`${input.type}.${input.key}`);
    return Promise.resolve(true);
  },
};
const run = (dryRun: boolean, overrides: { readonly wallNow?: () => number } = {}) => {
  if (!asSystem) throw new Error('no mc_system handle');
  return processRetention(
    {
      db: asSystem.handle,
      clock: new ManualClock(NOW),
      logger: silentLogger(),
      media,
      privateFiles,
      alerts,
      purger,
      mediaOrigin: 'https://media.example.test',
      ...overrides,
    },
    { dryRun },
  );
};
const plant = async () => {
  await raw('ruqyah_entries').insertOne(
    {
      _id: newId(),
      masjid_id: MASJID,
      status: 'deleted',
      deleted_at: new Date(NOW.getTime() - 31 * DAY),
      audio: { key: AUDIO },
    },
    { bypassDocumentValidation: true },
  );
  await raw('legal_orders').insertOne(
    { _id: newId(), status: 'closed', updated_at: new Date(NOW.getTime() - 3 * 366 * DAY), document_key: DOCUMENT },
    { bypassDocumentValidation: true },
  );
};

beforeAll(async () => {
  test = await createTestDatabase('retention-job');
  await runMigrations(t().db, MIGRATIONS);
  asSystem = await processUserHandle(t(), 'mc_system');
  await plant();
});
afterAll(async () => {
  await asSystem?.dispose();
  await test?.dispose();
});

describe('retention job (T8.7)', () => {
  it('dry run: counts, deletes nothing, audits the summary as a dry run', async () => {
    const result = await run(true);
    expect(result).toMatchObject({ dryRun: true, files: 0, counts: { ruqyah: 1, legalOrders: 1 } });
    expect(deleted).toEqual([]);
    expect(await raw('ruqyah_entries').countDocuments()).toBe(1);
    expect(await raw('legal_orders').countDocuments()).toBe(1);
    const summary = await raw('audit_log').findOne({ action: 'retention.run' });
    expect(summary).toMatchObject({ actor_type: 'system', meta: { dry_run: true, files: 0, partial: false } });
    expect(JSON.stringify(summary)).not.toContain(AUDIO); // counts only
  });

  it('a file that cannot be deleted keeps its record; the job fails and alerts the Super Admin once', async () => {
    failing = true;
    await expect(run(false)).rejects.toThrow(/could not be deleted/u);
    expect(await raw('ruqyah_entries').countDocuments()).toBe(1);
    expect(await raw('legal_orders').countDocuments()).toBe(1);
    expect(raised).toEqual(['retention_failed.2026-11-13']);
    failing = false;
  });

  it('a real run deletes the files first, then the records; audits counts only', async () => {
    const result = await run(false);
    expect(result).toMatchObject({ dryRun: false, files: 2, counts: { ruqyah: 1, legalOrders: 1 } });
    expect(deleted.sort()).toEqual([AUDIO, DOCUMENT].sort());
    expect(await raw('ruqyah_entries').countDocuments()).toBe(0);
    expect(await raw('legal_orders').countDocuments()).toBe(0);
    expect(
      await raw('audit_log').countDocuments({ action: 'retention.run', 'meta.dry_run': false, 'meta.files': 2 }),
    ).toBe(1);
    expect((await run(false)).counts).toMatchObject({ ruqyah: 0, legalOrders: 0 });
  });

  it('replaced files (F52): an unused one is deleted and leaves the CDN, a used one only its note; a failed one waits', async () => {
    const [unused, used, recent] = ['one', 'two', 'three'].map((name) => `m/${String(MASJID)}/${name}`);
    const recording = `m/${String(MASJID)}/a/four`;
    const masjid = newId();
    await raw('masjids').insertOne(
      {
        _id: masjid,
        photo_key: used,
        unused_media: [
          { key: unused, due: NOW },
          { key: recording, due: NOW },
          { key: used, due: NOW },
          { key: recent, due: new Date(NOW.getTime() + 1) },
        ],
      },
      { bypassDocumentValidation: true },
    );
    await t().db.command({ collMod: 'masjids', validationLevel: 'off' }); // the document above is not a whole masjid
    const left = async () =>
      ((await raw('masjids').findOne({ photo_key: used }))?.['unused_media'] as { key: string }[]).map(
        ({ key }) => key,
      );
    expect((await run(true)).counts['unusedMedia']).toBe(3);
    failing = true;
    await expect(run(false)).rejects.toThrow(/could not be deleted/u);
    failing = false;
    expect(await left()).toEqual([unused, recording, recent]);
    deleted.length = 0;
    purged.length = 0;
    expect(await run(false)).toMatchObject({ files: 2, counts: { unusedMedia: 2 } });
    expect(deleted).toEqual([unused, recording]);
    expect(purged.some((url) => url.endsWith(String(unused)))).toBe(true);
    expect(purged.some((url) => url.endsWith(recording))).toBe(true);
    expect(await left()).toEqual([recent]);
  });

  describe('many files (F52)', () => {
    const keys = Array.from({ length: 45 }, (_, n) => `m/many/${String(n).padStart(2, '0')}`);
    const MANY = { follow_code: 'TESTMANY' };
    const plantMany = async () => {
      await raw('masjids').deleteOne(MANY);
      await raw('masjids').insertOne({ _id: newId(), ...MANY, unused_media: keys.map((key) => ({ key, due: NOW })) });
      deleted.length = 0;
      purged.length = 0;
    };
    const left = async () =>
      ((await raw('masjids').findOne(MANY))?.['unused_media'] as { key: string }[]).map(({ key }) => key);

    it('stops when the time is over: what is done is purged and forgotten, the rest is for the next run', async () => {
      await plantMany();
      const start = Date.now();
      // The time ends with the first chunk.
      const wallNow = () => (deleted.length > 0 ? start + RETENTION_BUDGET_MS : start);
      expect(await run(false, { wallNow })).toMatchObject({ files: 20, partial: true, counts: { unusedMedia: 20 } });
      expect(deleted).toEqual(keys.slice(0, 20));
      expect(new Set(purged.map((url) => url.slice(url.indexOf('m/many/'))))).toEqual(new Set(keys.slice(0, 20)));
      expect(await left()).toEqual(keys.slice(20));
      expect(await run(false)).toMatchObject({ files: 25, partial: false });
      expect(await left()).toEqual([]);
    });

    it('a file that is used again while the run goes on is not deleted', async () => {
      await plantMany();
      const again = keys[44];
      const reuse = purger.purge;
      let done = false;
      purger.purge = async (urls) => {
        await reuse(urls);
        if (!done) await raw('masjids').updateOne(MANY, { $set: { photo_key: again } });
        done = true;
      };
      try {
        expect(await run(false)).toMatchObject({ files: 44, counts: { unusedMedia: 45 } });
      } finally {
        purger.purge = reuse;
      }
      expect(deleted).not.toContain(again);
      expect(await left()).toEqual([]);
    });
  });
});
