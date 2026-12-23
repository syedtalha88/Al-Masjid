// Measuring a load test (PHASE_09 T9.2): runs one k6 script in its own container and records, at the same time, the
// CPU and memory of every container, the event loop of every Node process, MongoDB's connections and operations, and
// how busy this PC is, because the load generator and the stack share it.
import { type ChildProcess, spawn } from 'node:child_process';
import { createReadStream, mkdirSync, rmSync } from 'node:fs';
import { cpus, freemem } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import type { TestDatabase } from '@mc/db/testing';

import { docker, LOAD_CONTAINERS, root, say } from './stack.ts';

/** k6 as a tool, not a dependency (docs read 23 Dec 2026: v2.4). */
const K6_IMAGE = 'grafana/k6:2.4.0@sha256:d41bb79cd8de5a7ad619b53570e3712633e8bff0937010a5c6c57a4747e7a276';
const K6_CONTAINER = 'mc-load-k6';
/** Below this much free memory the machine starts to swap, and the numbers mean nothing: the run is stopped. */
const MIN_FREE_MB = 500;

export const percentile = (values: readonly number[], p: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] ?? 0;
};
const round = (n: number, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);

export interface Latency {
  readonly count: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
}
export interface Resources {
  /** Per cent of one core. */
  readonly cpuMean: number;
  readonly cpuMax: number;
  readonly memoryMaxMb: number;
  /** Event loop: the middle and the worst of its once-a-second p99, and its worst single delay (ms). */
  readonly loopP99Median?: number;
  readonly loopP99Max?: number;
  readonly loopMax?: number;
  /** Share of the time the loop was busy (1 = always). */
  readonly loopUseMean?: number;
}
export interface Measured {
  readonly startedAt: string;
  readonly seconds: number;
  readonly settings: Readonly<Record<string, string>>;
  readonly requests: number;
  readonly perSecond: number;
  readonly failed: number;
  /** Requests k6 could not send in time: load that is missing from the numbers. */
  readonly dropped: number;
  readonly thresholdsPassed: boolean;
  /** By kind (`read`, `write`, `admin-read`) and by request name. */
  readonly kinds: Readonly<Record<string, Latency>>;
  readonly names: Readonly<Record<string, Latency>>;
  readonly statuses: Readonly<Record<string, number>>;
  readonly timeline: readonly { second: number; requests: number; p95: number; failed: number }[];
  readonly containers: Readonly<Record<string, Resources>>;
  readonly mongo: {
    readonly connectionsMax: number;
    readonly byProcess: Readonly<Record<string, number>>;
    readonly opsPerSecond: Readonly<Record<string, number>>;
  };
  readonly host: {
    readonly cpuMean: number;
    readonly cpuMax: number;
    readonly freeMemoryMinMb: number;
    readonly cores: number;
  };
}

const latencyOf = (values: readonly number[]): Latency => ({
  count: values.length,
  p50: round(percentile(values, 0.5)),
  p95: round(percentile(values, 0.95)),
  p99: round(percentile(values, 0.99)),
  max: round(percentile(values, 1)),
});

// --- samplers ---------------------------------------------------------------------------------------------------------

interface StatsLine {
  readonly Name: string;
  readonly CPUPerc: string;
  readonly MemUsage: string;
}
const UNIT: Readonly<Record<string, number>> = { B: 1 / 1048576, KiB: 1 / 1024, MiB: 1, GiB: 1024 };

function toMb(text: string): number {
  const match = /^([\d.]+)([A-Za-z]+)/.exec(text);
  return match ? Number(match[1]) * (UNIT[match[2] ?? ''] ?? 0) : 0;
}

/** `docker stats` until stopped (about one sample a second per container). */
function watchContainers() {
  const samples = new Map<string, { cpu: number[]; mb: number[] }>();
  const child = spawn('docker', ['stats', '--format', '{{json .}}'], { stdio: ['ignore', 'pipe', 'ignore'] });
  createInterface({ input: child.stdout }).on('line', (line) => {
    // The stream repaints a terminal: control codes stand before the JSON.
    const start = line.indexOf('{');
    if (start < 0) return;
    let row: StatsLine;
    try {
      row = JSON.parse(line.slice(start, line.lastIndexOf('}') + 1)) as StatsLine; // docker's own format
    } catch {
      return; // a container that is just going away
    }
    if (row.CPUPerc.startsWith('-')) return;
    const entry = samples.get(row.Name) ?? { cpu: [], mb: [] };
    entry.cpu.push(Number.parseFloat(row.CPUPerc));
    entry.mb.push(toMb(row.MemUsage));
    samples.set(row.Name, entry);
  });
  return { samples, stop: () => child.kill() };
}

/** One line of load/stack/event-loop.mjs. */
interface LoopLine {
  readonly p99: number;
  readonly max: number;
  readonly use: number;
}

/** The event-loop lines (load/stack/event-loop.mjs) a container wrote since `since`. */
function eventLoopOf(container: string, since: Date): LoopLine[] {
  let log: string;
  try {
    log = docker(['logs', '--since', since.toISOString(), container]);
  } catch {
    return []; // restarted or gone
  }
  return log
    .split('\n')
    .filter((line) => line.startsWith('{"mcLoad"'))
    .map((line) => JSON.parse(line) as LoopLine);
}

interface ServerStatus {
  readonly connections: { readonly current: number };
  readonly opcounters: Readonly<Record<string, number>>;
}
const serverStatus = async (db: TestDatabase) =>
  (await db.client.db('admin').command({ serverStatus: 1 })) as unknown as ServerStatus; // the command's fixed reply

/** MongoDB's connections every two seconds, in all and by process (`appName`). */
async function watchMongo(db: TestDatabase) {
  const before = await serverStatus(db);
  const started = performance.now();
  let connectionsMax = 0;
  const byProcess = new Map<string, number>();
  const sample = async () => {
    connectionsMax = Math.max(connectionsMax, (await serverStatus(db)).connections.current);
    const rows = await db.client
      .db('admin')
      .aggregate<{ _id: string | null; n: number }>([
        { $currentOp: { allUsers: true, idleConnections: true } },
        { $match: { appName: { $in: ['api-public', 'api-admin', 'worker'] } } },
        { $group: { _id: '$appName', n: { $sum: 1 } } },
      ])
      .toArray();
    for (const { _id, n } of rows) if (_id) byProcess.set(_id, Math.max(byProcess.get(_id) ?? 0, n));
  };
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void sample()
      .catch(() => undefined)
      .finally(() => {
        running = false;
      });
  }, 2000);
  return {
    async stop() {
      clearInterval(timer);
      const seconds = (performance.now() - started) / 1000;
      const after = await serverStatus(db);
      const opsPerSecond = Object.fromEntries(
        ['query', 'insert', 'update', 'delete', 'getmore', 'command'].map((key) => [
          key,
          round(((after.opcounters[key] ?? 0) - (before.opcounters[key] ?? 0)) / seconds),
        ]),
      );
      return { connectionsMax, byProcess: Object.fromEntries(byProcess), opsPerSecond };
    },
  };
}

/** This PC's CPU use and free memory; stops the run when memory runs out. */
function watchHost(onLowMemory: () => void) {
  const totals = () =>
    cpus().reduce(
      (sum, { times }) => {
        const all = times.user + times.nice + times.sys + times.idle + times.irq;
        return { all: sum.all + all, idle: sum.idle + times.idle };
      },
      { all: 0, idle: 0 },
    );
  let last = totals();
  const busy: number[] = [];
  let freeMin = Number.POSITIVE_INFINITY;
  let low = 0;
  const timer = setInterval(() => {
    const now = totals();
    busy.push((1 - (now.idle - last.idle) / Math.max(1, now.all - last.all)) * 100);
    last = now;
    const free = freemem() / 1048576;
    freeMin = Math.min(freeMin, free);
    low = free < MIN_FREE_MB ? low + 1 : 0;
    if (low === 5) onLowMemory();
  }, 1000);
  return {
    stop() {
      clearInterval(timer);
      return {
        cpuMean: round(mean(busy)),
        cpuMax: round(Math.max(0, ...busy)),
        freeMemoryMinMb: Math.round(freeMin),
        cores: cpus().length,
      };
    },
  };
}

// --- k6 ---------------------------------------------------------------------------------------------------------------

interface Request {
  readonly at: number;
  readonly ms: number;
  readonly name: string;
  readonly kind: string;
  readonly status: string;
  readonly failed: boolean;
}

/** Reads k6's CSV output: one row per metric and request, of which only the durations and drops are used. */
async function readCsv(file: string): Promise<{ requests: Request[]; dropped: number }> {
  const requests: Request[] = [];
  let dropped = 0;
  let columns: string[] | undefined;
  for await (const line of createInterface({ input: createReadStream(file) })) {
    const cells = line.split(',');
    if (!columns) {
      columns = cells;
      continue;
    }
    if (cells[0] === 'dropped_iterations') dropped += Number(cells[2]);
    if (cells[0] !== 'http_req_duration') continue;
    const cell = (name: string) => cells[columns?.indexOf(name) ?? -1] ?? '';
    const status = cell('status');
    requests.push({
      at: Number(cells[1]),
      ms: Number(cells[2]),
      name: cell('name'),
      kind: /kind=([a-z-]+)/.exec(line)?.[1] ?? 'other',
      status,
      failed: Number(status) < 200 || Number(status) >= 400,
    });
  }
  return { requests, dropped };
}

const group = <T>(values: readonly T[], key: (value: T) => string): Map<string, T[]> => {
  const groups = new Map<string, T[]>();
  for (const value of values) {
    const name = key(value);
    const list = groups.get(name);
    if (list) list.push(value);
    else groups.set(name, [value]);
  }
  return groups;
};

/**
 * Runs `load/<script>.js` and measures.
 *
 * @param script - null: no load, only what happens in `during` is measured.
 * @param during - runs beside the load (the resilience tests' restarts); the result waits for it.
 * @returns the numbers; a k6 threshold that failed is `thresholdsPassed: false`, not an error.
 * @throws when k6 itself fails, or this PC runs out of memory.
 */
export async function measure(
  db: TestDatabase,
  dir: string,
  script: string | null,
  settings: Readonly<Record<string, string>>,
  during?: () => Promise<void>,
): Promise<Measured> {
  const remove = () => {
    try {
      docker(['rm', '-f', K6_CONTAINER]);
    } catch {
      // none is left over
    }
  };
  remove();
  const csv = join(dir, 'k6.csv');
  rmSync(csv, { force: true });
  mkdirSync(dir, { recursive: true });
  const mount = (source: string, target: string) => `type=bind,source=${source},target=${target},readonly`;

  const started = new Date();
  const memory = { low: false };
  const host = watchHost(() => {
    memory.low = true;
    say(`less than ${String(MIN_FREE_MB)} MB free: stopping the load`);
    remove();
  });
  const containers = watchContainers();
  const mongo = await watchMongo(db);
  const k6: ChildProcess | null =
    script === null
      ? null
      : spawn(
          'docker',
          [
            // In Caddy's network, so `*.localhost` is the stack and the load leaves this machine by no route.
            ...[
              'run',
              '--name',
              K6_CONTAINER,
              '--network',
              'container:mc-dev-caddy-1',
              '--cpus',
              '3',
              '--memory',
              '768m',
            ],
            ...['--mount', mount(join(root, 'load'), '/load'), '--mount', mount(join(dir, 'data'), '/data')],
            ...['-e', 'K6_CSV_TIME_FORMAT=unix_milli'],
            ...Object.entries(settings).flatMap(([name, value]) => ['-e', `${name}=${value}`]),
            ...[K6_IMAGE, 'run', '--quiet', '--no-usage-report', '--out', 'csv=/tmp/k6.csv', `/load/${script}.js`],
          ],
          { stdio: ['ignore', 'inherit', 'inherit'] },
        );
  const exited = k6 ? new Promise<number | null>((resolve) => k6.once('exit', resolve)) : Promise.resolve(0);
  let code: number | null;
  try {
    [code] = await Promise.all([exited, during?.()]);
  } finally {
    containers.stop();
  }
  const mongoResult = await mongo.stop();
  const hostResult = host.stop();
  if (memory.low) throw new Error('the run was stopped: this PC ran out of memory');
  if (code !== 0 && code !== 99) throw new Error(`k6 ended with ${String(code)}`); // 99: a threshold was missed
  const wallSeconds = (Date.now() - started.getTime()) / 1000;
  if (k6) docker(['cp', `${K6_CONTAINER}:/tmp/k6.csv`, csv]);
  remove();

  const { requests, dropped } = k6 ? await readCsv(csv) : { requests: [], dropped: 0 };
  rmSync(csv, { force: true });
  const first = requests.reduce((least, request) => Math.min(least, request.at), Number.POSITIVE_INFINITY);
  const last = requests.reduce((most, request) => Math.max(most, request.at), 0);
  const seconds = k6 ? Math.max(1, (last - first) / 1000) : wallSeconds;
  const latencies = (key: (request: Request) => string) =>
    Object.fromEntries([...group(requests, key)].map(([name, list]) => [name, latencyOf(list.map((r) => r.ms))]));
  const timeline = [...group(requests, (request) => String(Math.floor((request.at - first) / 1000)))]
    .map(([second, list]) => ({
      second: Number(second),
      requests: list.length,
      p95: latencyOf(list.map((request) => request.ms)).p95,
      failed: list.filter((request) => request.failed).length,
    }))
    .sort((a, b) => a.second - b.second);

  const resources: Record<string, Resources> = {};
  for (const [name, { cpu, mb }] of containers.samples) {
    if (!name.startsWith('mc-')) continue;
    const loop = (LOAD_CONTAINERS as readonly string[]).includes(name) ? eventLoopOf(name, started) : [];
    resources[name] = {
      cpuMean: round(mean(cpu)),
      cpuMax: round(Math.max(...cpu)),
      memoryMaxMb: Math.round(Math.max(...mb)),
      ...(loop.length > 0
        ? {
            loopP99Median: percentile(
              loop.map((line) => line.p99),
              0.5,
            ),
            loopP99Max: Math.max(...loop.map((line) => line.p99)),
            loopMax: Math.max(...loop.map((line) => line.max)),
            loopUseMean: round(mean(loop.map((line) => line.use)), 3),
          }
        : {}),
    };
  }
  return {
    startedAt: started.toISOString(),
    seconds: round(seconds),
    settings: { ...settings },
    requests: requests.length,
    perSecond: round(requests.length / seconds),
    failed: requests.filter((request) => request.failed).length,
    dropped,
    thresholdsPassed: code === 0,
    kinds: latencies((request) => request.kind),
    names: latencies((request) => request.name),
    statuses: Object.fromEntries([...group(requests, (r) => r.status)].map(([status, list]) => [status, list.length])),
    timeline,
    containers: resources,
    mongo: mongoResult,
    host: hostResult,
  };
}
