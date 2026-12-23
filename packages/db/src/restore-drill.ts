// Restore drill on the local Docker MongoDB (PHASE_09 T9.5, scripts/restore-drill.ts): what a database holds, compared
// before and after a dump and restore, and the scratch copy's clean-up. Local only by construction: every function
// refuses a host other than this machine, and only a database with a drill name can ever be dropped.
import { type Document, MongoClient } from 'mongodb';

/** The only names the drill creates and drops: `mc_restore_drill_<YYYYMMDDHHMMSS>`. */
const DRILL_NAME = /^mc_restore_drill_\d{14}$/;
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/** @returns the scratch database name of a drill started at `now` (UTC). */
export const drillDatabaseName = (now: Date): string =>
  `mc_restore_drill_${now.toISOString().replaceAll(/\D/g, '').slice(0, 14)}`;

/**
 * Refuses everything but a plain `mongodb://` address of this machine.
 *
 * @throws Error naming the host only (never the credentials).
 */
export function assertLocalMongo(uri: string): void {
  const url = new URL(uri);
  if (url.protocol !== 'mongodb:' || !LOCAL_HOSTS.has(url.hostname)) {
    throw new Error(`the restore drill refuses non-local host ${url.hostname}`);
  }
}

/** One collection: how many documents, and MongoDB's own hash over all of them (`dbHash`). */
export interface CollectionPrint {
  readonly count: number;
  readonly md5: string;
}
export interface DatabasePrint {
  readonly collections: Readonly<Record<string, CollectionPrint>>;
  /** View name → its definition (source and pipeline) as text. */
  readonly views: Readonly<Record<string, string>>;
}

async function withClient<T>(rootUri: string, fn: (client: MongoClient) => Promise<T>): Promise<T> {
  assertLocalMongo(rootUri);
  const client = new MongoClient(rootUri, { serverSelectionTimeoutMS: 5000, appName: 'mc-restore-drill' });
  try {
    await client.connect();
    return await fn(client);
  } finally {
    await client.close();
  }
}

/**
 * Reads what `database` holds (local root user: `dbHash` is an administrator's command).
 *
 * @throws when the host is not this machine.
 */
export function fingerprintDatabase(rootUri: string, database: string): Promise<DatabasePrint> {
  return withClient(rootUri, async (client) => {
    const db = client.db(database);
    const hashes = (await db.command({ dbHash: 1 }))['collections'] as Record<string, string>; // dbHash's fixed reply
    const collections: Record<string, CollectionPrint> = {};
    const views: Record<string, string> = {};
    const infos = await db.listCollections<{ name: string; type?: string; options?: Document }>().toArray();
    for (const { name, type, options } of infos) {
      if (name.startsWith('system.')) continue; // holds the views with the database's own name in them
      if (type === 'view') views[name] = JSON.stringify([options?.['viewOn'], options?.['pipeline']]);
      else collections[name] = { count: await db.collection(name).countDocuments(), md5: hashes[name] ?? '' };
    }
    return { collections, views };
  });
}

export interface RestoreComparison {
  /** Collections that hold exactly the same documents. */
  readonly equal: readonly string[];
  /** Written to by the running app while the dump was made: not comparable (the source's own hash changed). */
  readonly changedMeanwhile: readonly string[];
  /** Everything else: missing, extra or different collections and views — a failed restore. */
  readonly different: readonly string[];
}

/** Compares the restored copy with the source as it was before and after the dump. */
export function compareRestore(
  before: DatabasePrint,
  after: DatabasePrint,
  restored: DatabasePrint,
): RestoreComparison {
  const equal: string[] = [];
  const changedMeanwhile: string[] = [];
  const different: string[] = [];
  const collections = new Set([...Object.keys(after.collections), ...Object.keys(restored.collections)]);
  for (const name of [...collections].sort()) {
    const copy = restored.collections[name];
    const now = after.collections[name];
    if (copy && copy.md5 === now?.md5) equal.push(name);
    else if (copy && now && before.collections[name]?.md5 !== now.md5) changedMeanwhile.push(name);
    else different.push(name);
  }
  for (const name of new Set([...Object.keys(after.views), ...Object.keys(restored.views)])) {
    if (after.views[name] !== restored.views[name]) different.push(name);
  }
  return { equal, changedMeanwhile, different };
}

/**
 * Drops a drill's scratch database — nothing else.
 *
 * @throws when `database` is not a drill name, or the host is not this machine.
 */
export function dropDrillDatabase(rootUri: string, database: string): Promise<void> {
  if (!DRILL_NAME.test(database)) {
    return Promise.reject(new Error(`the restore drill refuses to drop ${database}: not a drill database`));
  }
  return withClient(rootUri, async (client) => {
    await client.db(database).dropDatabase();
  });
}
