// Loaded into the API and worker containers of a load test (NODE_OPTIONS=--import): writes one line a second to the
// container's log with the event loop's delay and use and the process's memory. Never part of an image.
import { writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import process from 'node:process';
import { setInterval, setTimeout } from 'node:timers';

const RESOLUTION_MS = 10;

// The healthcheck is a short Node process in the same container: it has nothing to say here.
if (/(public|admin|worker)\.mjs$/.test(process.argv[1] ?? '')) {
  const delay = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
  delay.enable();
  let use = performance.eventLoopUtilization();
  let cpu = process.cpuUsage();
  // A histogram value is the time between two timer ticks, so the timer's own interval is taken off.
  const lag = (ns) => Math.max(0, Math.round((ns / 1e6 - RESOLUTION_MS) * 10) / 10);
  setInterval(() => {
    const useNow = performance.eventLoopUtilization();
    const cpuUsed = process.cpuUsage(cpu);
    cpu = process.cpuUsage();
    const line = {
      mcLoad: 1,
      at: Date.now(),
      p50: lag(delay.percentile(50)),
      p99: lag(delay.percentile(99)),
      max: lag(delay.max),
      use: Math.round(performance.eventLoopUtilization(useNow, use).utilization * 1000) / 1000,
      cpuMs: Math.round((cpuUsed.user + cpuUsed.system) / 1000),
      rssMb: Math.round(process.memoryUsage.rss() / 1048576),
    };
    use = useNow;
    delay.reset();
    process.stdout.write(`${JSON.stringify(line)}\n`);
  }, 1000).unref();

  // Where the CPU goes: `docker kill -s USR2 <container>` records 10 s into /tmp/load.cpuprofile (see load/README.md).
  process.on('SIGUSR2', () => {
    const session = new Session();
    session.connect();
    void (async () => {
      await session.post('Profiler.enable');
      await session.post('Profiler.start');
      setTimeout(() => {
        void session.post('Profiler.stop').then(({ profile }) => {
          writeFileSync('/tmp/load.cpuprofile', JSON.stringify(profile));
          session.disconnect();
        });
      }, 10_000);
    })();
  });
}
