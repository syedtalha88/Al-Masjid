// The push service of a load test: HTTPS like the real ones, answers after 50 to 300 ms, and counts what each phone
// got. The worker of the load stack reaches it under the real services' names (extra_hosts in docker-compose.load.yml),
// so the shipped worker runs unchanged and nothing leaves this machine.
//   443  POST <any path>      201, or 410 for a phone whose path contains /gone-
//   9090 GET /counts          {requests, gone, phones: {<path>: accepted}, perSecond: {<unix second>: accepted}}
//   9090 POST /reset?min=&max= forget everything, set the delay in ms
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { setTimeout as sleep } from 'node:timers/promises';
import { URL } from 'node:url';

let delay = { min: 50, max: 300 };
let state = { requests: 0, gone: 0, phones: new Map(), perSecond: new Map() };

const pushes = https.createServer(
  { cert: readFileSync('/data/push-service.crt'), key: readFileSync('/data/push-service.key') },
  (req, res) => {
    req.resume();
    req.on('end', async () => {
      // Counted when the message has arrived, like a real service: what happens to the answer is the sender's problem.
      const run = state;
      run.requests += 1;
      const gone = req.url.includes('/gone-');
      if (gone) run.gone += 1;
      else {
        run.phones.set(req.url, (run.phones.get(req.url) ?? 0) + 1);
        const second = Math.floor(Date.now() / 1000);
        run.perSecond.set(second, (run.perSecond.get(second) ?? 0) + 1);
      }
      await sleep(delay.min + Math.random() * (delay.max - delay.min));
      res.writeHead(gone ? 410 : 201).end();
    });
  },
);
pushes.keepAliveTimeout = 60_000;
pushes.listen(443);

http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://control');
    if (req.method === 'POST' && url.pathname === '/reset') {
      delay = { min: Number(url.searchParams.get('min') ?? 50), max: Number(url.searchParams.get('max') ?? 300) };
      state = { requests: 0, gone: 0, phones: new Map(), perSecond: new Map() };
      res.writeHead(204).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(
      JSON.stringify({
        requests: state.requests,
        gone: state.gone,
        phones: Object.fromEntries(state.phones),
        perSecond: Object.fromEntries(state.perSecond),
      }),
    );
  })
  .listen(9090);
