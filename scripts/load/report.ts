// Tables and charts from the results of `pnpm load` (PHASE_09 T9.2): Markdown on the screen, one SVG per chart. The
// text around them (what the numbers mean) is written by a person into docs/reports/LOAD_T9.2.md.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ExplainedQuery } from './explain.ts';
import type { Measured } from './measure.ts';
import type { Fanout } from './push.ts';

interface Result {
  readonly load?: Measured;
  readonly fanout?: Fanout;
  readonly queries?: readonly ExplainedQuery[];
}

const LOADS = ['read-mix', 'version-storm', 'admin-burst', 'origin-misses'] as const;
const PUSHES = ['fan-out', 'restart-redis', 'restart-worker', 'kill-worker', 'publish-without-redis'] as const;
const RESTARTS = ['restart-api', ...PUSHES.slice(1)] as const;

const row = (cells: readonly (string | number | undefined)[]) =>
  `| ${cells.map((cell) => String(cell ?? '–')).join(' | ')} |`;
const table = (head: readonly string[], rows: readonly (readonly (string | number | undefined)[])[]) =>
  [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n');
const share = (part: number, all: number) => `${((100 * part) / Math.max(1, all)).toFixed(3)} %`;

/** A single line over the seconds of a test, with an optional limit: readable in the light and the dark theme. */
function lineChart(options: {
  readonly title: string;
  readonly points: readonly { readonly second: number; readonly value: number }[];
  readonly unit: string;
  readonly limit?: number;
}): string {
  const { title, points, unit, limit } = options;
  const [width, height, left, right, top, bottom] = [720, 220, 52, 16, 40, 28];
  const last = Math.max(1, ...points.map((point) => point.second));
  const highest = Math.max(1, limit ?? 0, ...points.map((point) => point.value));
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((n) => highest / n <= 4) ?? highest;
  const ceiling = Math.ceil((highest * 1.05) / step) * step;
  const x = (second: number) => left + (second / last) * (width - left - right);
  const y = (value: number) => height - bottom - (value / ceiling) * (height - top - bottom);
  const at = (n: number) => n.toFixed(1);
  const grid = Array.from({ length: Math.round(ceiling / step) + 1 }, (_, i) => i * step);
  const every = [5, 10, 20, 30, 60, 120].find((n) => last / n <= 8) ?? last;
  const ticks = Array.from({ length: Math.floor(last / every) + 1 }, (_, i) => i * every);
  const path = points.map((point, i) => `${i === 0 ? 'M' : 'L'}${at(x(point.second))} ${at(y(point.value))}`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(width)} ${String(height)}" role="img" aria-label="${title}" font-family="system-ui, sans-serif" font-size="12">
<style>
.bg { fill: #ffffff } .ink { fill: #191919 } .soft { fill: #666666 } .grid { stroke: #e4e4e4 } .limit { stroke: #666666 } .line { stroke: #257de0 }
@media (prefers-color-scheme: dark) { .bg { fill: #191919 } .ink { fill: #efefef } .soft { fill: #9c9c9c } .grid { stroke: #383838 } .limit { stroke: #9c9c9c } .line { stroke: #338ced } }
</style>
<rect class="bg" width="100%" height="100%" rx="8"/>
<text class="ink" x="16" y="22" font-size="14" font-weight="600">${title}</text>
${grid.map((n) => `<line class="grid" x1="${String(left)}" x2="${String(width - right)}" y1="${at(y(n))}" y2="${at(y(n))}"/><text class="soft" x="${String(left - 8)}" y="${at(y(n) + 4)}" text-anchor="end">${String(n)}</text>`).join('\n')}
${ticks.map((n) => `<text class="soft" x="${at(x(n))}" y="${String(height - 8)}" text-anchor="middle">${String(n)} s</text>`).join('\n')}
${limit === undefined ? '' : `<line class="limit" stroke-dasharray="4 4" x1="${String(left)}" x2="${String(width - right)}" y1="${at(y(limit))}" y2="${at(y(limit))}"/><text class="soft" x="${String(width - right)}" y="${at(y(limit) - 6)}" text-anchor="end">limit ${String(limit)} ${unit}</text>`}
<path class="line" d="${path}" fill="none" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
</svg>
`;
}

/**
 * Prints the tables of every result found in `<dir>/results` and writes the charts to `charts`.
 *
 * @throws when there are no results.
 */
export function report(dir: string, charts: string): void {
  const read = (name: string): Result | undefined => {
    const file = join(dir, 'results', `${name}.json`);
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Result) : undefined; // run.ts wrote it
  };
  const some = <N extends string>(names: readonly N[]) =>
    names.flatMap((name) => {
      const result = read(name);
      return result ? [{ name, ...result }] : [];
    });
  const loads = some([...LOADS, 'restart-api']).flatMap(({ name, load }) => (load ? [{ name, load }] : []));
  if (loads.length === 0) throw new Error(`no results in ${dir}`);
  const print = (title: string, text: string) => {
    process.stdout.write(`\n### ${title}\n\n${text}\n`);
  };

  print(
    'Answers',
    table(
      ['Test', 'Kind', 'Requests', 'p50 ms', 'p95 ms', 'p99 ms', 'max ms'],
      loads.flatMap(({ name, load }) =>
        [
          ...Object.entries(load.kinds),
          ...Object.entries(load.names).map(([key, value]) => [`· ${key}`, value] as const),
        ].map(([kind, value]) => [name, kind, value.count, value.p50, value.p95, value.p99, value.max]),
      ),
    ),
  );
  print(
    'Totals',
    table(
      [
        'Test',
        'Requests / s',
        'Failed',
        'Not sent in time',
        'k6 limits',
        'MongoDB connections (most)',
        'by process',
        'Queries / s',
        'PC CPU mean / max',
        'PC free memory (least)',
      ],
      some([...LOADS, 'fan-out', ...RESTARTS]).flatMap(({ name, load }) =>
        load
          ? [
              [
                name,
                load.perSecond,
                `${String(load.failed)} (${share(load.failed, load.requests)})`,
                load.dropped,
                load.requests === 0 ? '–' : load.thresholdsPassed ? 'passed' : 'missed',
                load.mongo.connectionsMax,
                Object.entries(load.mongo.byProcess)
                  .map(([process, n]) => `${process} ${String(n)}`)
                  .join(', '),
                load.mongo.opsPerSecond['query'],
                `${String(load.host.cpuMean)} / ${String(load.host.cpuMax)} %`,
                `${String(load.host.freeMemoryMinMb)} MB`,
              ],
            ]
          : [],
      ),
    ),
  );
  print(
    'Containers',
    table(
      [
        'Test',
        'Container',
        'CPU mean / max (% of a core)',
        'Memory max MB',
        'Loop lag p99: middle / worst second (ms)',
        'Loop busy',
      ],
      some([...LOADS, 'fan-out']).flatMap(({ name, load }) =>
        Object.entries(load?.containers ?? {})
          .filter(([container]) => !container.includes('mailpit') && !container.includes('push-service'))
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([container, use]) => [
            name,
            container.replace(/^mc-(dev|load)-/, ''),
            `${String(use.cpuMean)} / ${String(use.cpuMax)}`,
            use.memoryMaxMb,
            use.loopP99Median === undefined ? '–' : `${String(use.loopP99Median)} / ${String(use.loopP99Max)}`,
            use.loopUseMean === undefined ? '–' : `${String(Math.round(use.loopUseMean * 100))} %`,
          ]),
      ),
    ),
  );
  print(
    'Notifications',
    table(
      ['Test', 'Phones', 'Job', 'Sent', 'Pruned', 'Failed', 'Lost', 'Doubled', 'Seconds'],
      some(PUSHES).flatMap(({ name, fanout: f }) =>
        f ? [[name, f.phones, f.status, f.sent, f.pruned, f.failed, f.lost, f.doubled, f.seconds]] : [],
      ),
    ),
  );
  print(
    'Requests while something restarts',
    table(
      ['Test', 'Requests', 'Failed', 'Seconds with a failure', 'read p95 ms', 'read max ms'],
      some(RESTARTS).flatMap(({ name, load }) =>
        load
          ? [
              [
                name,
                load.requests,
                load.failed,
                load.timeline.filter((second) => second.failed > 0).length,
                load.kinds['read']?.p95,
                load.kinds['read']?.max,
              ],
            ]
          : [],
      ),
    ),
  );
  print(
    'The ten queries sent most often',
    table(
      [
        'Process',
        'Operation',
        'Filter',
        'Times',
        'Plan',
        'Index',
        'Returned',
        'Documents read',
        'Keys read',
        'p95 ms',
        'Good',
      ],
      (read('explain')?.queries ?? []).map((q) => [
        q.process,
        `${q.operation} ${q.collection}`,
        `\`${q.shape.replaceAll('|', '/')}\``,
        q.count,
        q.stages.join(' › '),
        q.indexes.join(', '),
        q.returned,
        q.docsExamined,
        q.keysExamined,
        q.msP95,
        q.ok ? 'yes' : 'NO',
      ]),
    ),
  );

  mkdirSync(charts, { recursive: true });
  const chart = (name: string, svg: string) => {
    writeFileSync(join(charts, `${name}.svg`), svg);
  };
  for (const { name, load } of loads) {
    if (load.timeline.length === 0) continue;
    const points = load.timeline.map(({ second, p95 }) => ({ second, value: p95 }));
    const writes = name === 'admin-burst';
    chart(
      name,
      lineChart({ title: `${name}: p95 of each second (ms)`, points, unit: 'ms', ...(writes ? {} : { limit: 150 }) }),
    );
  }
  for (const { name, fanout } of some(PUSHES)) {
    if (!fanout) continue;
    const sent = new Map(fanout.perSecond.map(({ second, accepted }) => [second, accepted]));
    const last = Math.max(0, ...sent.keys());
    // Seconds without a delivery count too: the gap while something restarts is what the chart is for.
    const points = Array.from({ length: last + 2 }, (_, second) => ({ second, value: sent.get(second) ?? 0 }));
    chart(`push_${name}`, lineChart({ title: `${name}: notifications delivered in each second`, points, unit: '' }));
  }
}
