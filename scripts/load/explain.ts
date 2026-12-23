// The ten hottest queries and what each costs (PHASE_09 T9.2, 01 §8). MongoDB's profiler writes down the commands the
// running processes really send during a short mixed load; the ten sent most often are then explained as they were sent,
// so no query is copied by hand.
import type { TestDatabase } from '@mc/db/testing';
type Doc = Record<string, unknown>;

export interface ExplainedQuery {
  readonly collection: string;
  readonly operation: string;
  /** The filter's fields, without values. */
  readonly shape: string;
  readonly count: number;
  readonly process: string;
  readonly stages: readonly string[];
  readonly indexes: readonly string[];
  readonly returned: number;
  readonly docsExamined: number;
  readonly keysExamined: number;
  /** Server time over all profiled calls (ms). */
  readonly msP95: number;
  readonly ok: boolean;
}

const PROFILE_BYTES = 64 * 1024 * 1024;

const isDoc = (value: unknown): value is Doc =>
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;

/** A filter's field names and operators, values left out: queries that differ only in values are one query. */
function shapeOf(value: unknown): string {
  if (Array.isArray(value)) return isDoc(value[0]) ? `[${value.map(shapeOf).join(', ')}]` : '[…]';
  if (!isDoc(value)) return '…';
  return `{${Object.entries(value)
    .map(([key, inner]) => (isDoc(inner) || Array.isArray(inner) ? `${key}: ${shapeOf(inner)}` : key))
    .join(', ')}}`;
}

/** Starts writing down every command on the scratch database. */
export async function startProfiler({ db }: TestDatabase): Promise<void> {
  await db.command({ profile: 0 });
  await db
    .collection('system.profile')
    .drop()
    .catch(() => undefined);
  await db.createCollection('system.profile', { capped: true, size: PROFILE_BYTES });
  await db.command({ profile: 2 });
}

/** Stops the profiler and explains the ten queries that ran most often. */
export async function explainHottest({ db }: TestDatabase, top = 10): Promise<ExplainedQuery[]> {
  await db.command({ profile: 0 });
  const entries = await db
    .collection<Doc>('system.profile')
    .find({ appName: { $in: ['api-public', 'api-admin', 'worker'] }, op: { $in: ['query', 'command', 'update'] } })
    .toArray();
  const groups = new Map<
    string,
    { command: Doc; name: string; operation: string; shape: string; ms: number[]; process: string }
  >();
  for (const entry of entries) {
    const command = entry['command'];
    if (!isDoc(command)) continue;
    const operation = ['find', 'aggregate', 'count'].find((name) => typeof command[name] === 'string');
    if (operation === undefined) continue;
    const name = String(command[operation]);
    const shape = shapeOf(command['filter'] ?? command['query'] ?? command['pipeline'] ?? {});
    const key = `${operation} ${name} ${shape} ${shapeOf(command['sort'] ?? {})}`;
    const group = groups.get(key) ?? { command, name, operation, shape, ms: [], process: String(entry['appName']) };
    group.ms.push(Number(entry['millis'] ?? 0));
    groups.set(key, group);
  }
  const hottest = [...groups.values()].sort((a, b) => b.ms.length - a.ms.length).slice(0, top);

  const explained: ExplainedQuery[] = [];
  for (const { command, name, operation, shape, ms, process } of hottest) {
    // Session, transaction and cluster fields belong to the call, not to the query.
    const own = ['find', 'aggregate', 'count', 'filter', 'query', 'pipeline', 'sort', 'limit', 'projection', 'cursor'];
    const query = Object.fromEntries(Object.entries(command).filter(([key]) => own.includes(key)));
    const plan = await db.command({ explain: query, verbosity: 'executionStats' });
    const stages = new Set<string>();
    const indexes = new Set<string>();
    let returned = 0;
    let docsExamined = 0;
    let keysExamined = 0;
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (isDoc(value)) {
        if (typeof value['stage'] === 'string') stages.add(value['stage']);
        if (typeof value['indexName'] === 'string') indexes.add(value['indexName']);
        if (typeof value['totalDocsExamined'] === 'number') {
          docsExamined += value['totalDocsExamined'];
          keysExamined += Number(value['totalKeysExamined'] ?? 0);
          returned = Math.max(returned, Number(value['nReturned'] ?? 0));
        }
        for (const [key, inner] of Object.entries(value)) if (key !== 'rejectedPlans') walk(inner);
      }
    };
    walk(plan);
    ms.sort((a, b) => a - b);
    explained.push({
      collection: name,
      operation,
      shape,
      count: ms.length,
      process,
      stages: [...stages],
      indexes: [...indexes],
      returned,
      docsExamined,
      keysExamined,
      msP95: ms[Math.ceil(ms.length * 0.95) - 1] ?? 0,
      ok: !stages.has('COLLSCAN') && docsExamined <= Math.max(2, 2 * returned),
    });
  }
  return explained;
}
