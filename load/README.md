# Load and resilience tests

`pnpm load` runs k6 against a production-like stack on this machine (PHASE_09 T9.2; sizes: DECISIONS #228). The results
of the last measured run are in `docs/reports/LOAD_T9.2.md`.

## Use

You need Docker, the local MongoDB and Redis (`pnpm db:start`) and about 2 GB of free memory. Close other heavy programs:
k6 and the stack share the machine.

```
pnpm load up                       # the load stack with its own database: 1,000 masjids, 10 with 5,000 followers each
pnpm load read-mix --quick         # a short run (20 s) that proves the script works; its numbers don't count
pnpm load all                      # every test, one after the other, about 20 minutes
pnpm load report                   # tables on the screen, charts into docs/reports/evidence/PHASE_09_T9.2_load
pnpm load down                     # removes the database, its users' roles and the stand-in; the stack before is back
```

`--out <folder>` (outside the repository) chooses where the state and the results go; use the same one for every
command. It must not have a `data` folder in it yet: `up` makes one and `down` deletes it. `up` replaces a running `pnpm stack:up` or `pnpm stack:up:test`, and `down` starts it again.

| Test                    | What happens                                                            | Settings (`--set NAME=n`)               |
| ----------------------- | ----------------------------------------------------------------------- | --------------------------------------- |
| `read-mix`              | Phones read versions, bundles, feeds and posts; a few masjids publish   | `RATE`, `DURATION`, `WRITES_PER_MINUTE` |
| `version-storm`         | A masjid publishes and all its followers open the app within a minute   | `FOLLOWERS`, `WINDOW`                   |
| `admin-burst`           | Many admins save timings and publish at once                            | `WRITES`, `DURATION`                    |
| `fan-out`               | One notice goes to every follower of a big masjid                       | `up --followers`                        |
| `origin-misses`         | Only cache misses, straight at the servers                              | `RATE`, `DURATION`                      |
| `restart-api`           | All four API replicas restart one by one in the middle of a fan-out     |                                         |
| `restart-redis`         | Redis restarts in the middle of a fan-out                               |                                         |
| `restart-worker`        | The worker restarts in the middle of a fan-out, as in a deploy          |                                         |
| `kill-worker`           | The worker is killed in the middle of a fan-out, without time to finish |                                         |
| `publish-without-redis` | A masjid publishes while Redis is down                                  |                                         |
| `explain`               | The ten queries sent most often, each with its plan                     |                                         |

Each push test uses a big masjid of its own, so run `pnpm load up` again before you repeat them all.

Where does the CPU time go? `docker kill -s USR2 mc-dev-api-public-1` records 10 seconds into `/tmp/load.cpuprofile` in
that container. Copy it out with
`docker exec mc-dev-api-public-1 /nodejs/bin/node -e "process.stdout.write(require('fs').readFileSync('/tmp/load.cpuprofile'))"`
and open it in Chrome DevTools (Performance).

## What it never does

- It sends nothing beyond this machine. The push services are a stand-in (`load/stack/push-service.mjs`) that the worker
  finds under their real names; k6 runs inside Docker's own network.
- The k6 scripts refuse every address that is not local. `ALLOW_REMOTE_LOAD=<exact host name>` lifts that for one host.
- It does not touch the development database. Everything is in a database called `test_load_…`, which `down` removes.

## A full-size run

The original sizes (2,000 requests a second for 10 minutes, 50,000 followers, 300 cache misses a second for 10 minutes)
need a stronger machine for k6 than the one under test:

```
pnpm load up --followers 50000 --big 7
pnpm load read-mix --set RATE=2000 --set DURATION=600
pnpm load version-storm --set FOLLOWERS=50000
pnpm load admin-burst --set WRITES=5000 --set DURATION=60
pnpm load fan-out
pnpm load origin-misses --set RATE=300 --set DURATION=600
```

**Staging** needs the owner's go first, and a temporary exception in Cloudflare and the firewall for the address the load
comes from (owner task O94). The scripts also need real masjid ids there: `load/lib/phone.js` reads `/data/targets.json`,
which `scripts/load/seed.ts` writes for the local database. Never run them against production.
