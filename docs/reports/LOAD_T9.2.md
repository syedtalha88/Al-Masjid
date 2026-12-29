# Load and resilience tests (T9.2)

23 Dec 2026, on the development PC, with `pnpm load` ([how to use it](../../load/README.md)). Sizes: DECISIONS #228 (medium). Changes that came out of it: DECISIONS #234.

## Result

At the agreed sizes every test passes: reads answer well under 150 ms (p95), no request failed, and no notification was lost in any restart. The first runs missed the target by far (p95 2.3 s in
the version storm). The cause was in our app and its settings, not in this PC, and it is fixed.

| Acceptance (T9.2) | Result |
| --- | --- |
| p95 of the API ≤ 150 ms on cache misses | **Met at the agreed sizes:** read mix 39 ms (repeat: 22 ms), version storm 7 ms, origin misses 9 ms. Not met at 300 cache misses a second while the API restarts, see "Limits found" |
| Error rate < 0.1 % | **Met:** 0 failed of about 98,000 requests in the ten tests |
| MongoDB connections below the pool and tier limits | **Partly.** All processes together had at most 67 open. But at 300 requests/s each copy of the public API opened all 20 connections of its pool. At 50/s it stayed below. A pool of 40 did not make it faster (accepted, DECISIONS #235, 25 Dec 2026) |
| (f) Resilience: no lost notification, no 5xx burst over 30 s | **Met:** five disturbances, 0 lost. No failed request on 23 Dec; the API restart *with* notifications (24 Dec) has no request figures, see below |
| Plans of the 10 hottest queries | **Met:** every one uses an index, none reads more documents than it needs |

## Corrected on 24 Dec 2026

The phase check read this report against the raw results. Three things were wrong or missing:

- **Restarting the API copies was not tested with notifications.** The first version said "five disturbances, 0 lost". On 23 Dec only four of them had a notification on its way: Redis restarted, worker restarted, worker killed,
  published without Redis. The API restart had readers only. The test sends a notification now. It ran five times on 24 Dec: all four API
  containers restarted one by one in the middle of a fan-out, and every job completed with all its notifications sent and none failed. In the last run each of the 4,975 phones got exactly one (the counts of the earlier runs are not kept). The restarts began when a fifth of the phones had been
  reached; the last of the four copies came back a few seconds after the last notification.
  **Not measured:** response times and failed requests beside it. Another program used this PC's memory, and the load script stopped its readers each time (less than 500 MB free). The 23 Dec run without
  notifications had 0 failed requests.
- **The code changed after the runs.** The main runs ended at 20:39. At 20:24 the API copies still had 0.75 CPU (now 1.00), and at 21:17 `d2a30dec` stopped sharing feed pages with a cursor or a page size.
  The load scripts never ask for such a page, so the measured requests take the same way as before, but the tables were not measured again.
- **The raw results were not in the repository.** They are now: [raw](evidence/PHASE_09_T9.2_load/raw/).

## What this does not prove

- **The real server.** k6, MongoDB and the app shared one PC (i5-11400H, 12 threads, 16 GB). In production the database is Atlas, over the network: every database read takes longer than here, and a bundle needs
  several. The VPS has 4 CPUs for staging and production together; the containers here had its limits, but not its processor.
- **Cloudflare.** Nothing here went through it. The hit ratio of 95 % or more can only be measured on staging, after the owner's go (O94).
- **The full size:** 2,000 requests/s, 50,000 followers, 300 cache misses/s for 10 minutes. The scripts can do it with other settings; recommended before a launch beyond the pilot.
- **Real push services.** A stand-in answered in 50 to 300 ms.
- **Long runs.** The longest took 3 minutes, so slow memory growth would not show.

## Method

- The shipped server image with the replicas and limits of `docker-compose.vps.yml` as they were that evening (public API 2 × 0.75 CPU), a database of its own with 1,000 masjids, 10 of them with 5,000 followers.
  Without Cloudflare in front, every request reaches the app.
- The main runs went one after the other, 20:24 to 20:39, each at full size. The stack had answered one 20-second storm before, so it was **warm**. What a cold start costs is measured separately below.
- "Free memory (least)" is the PC's. It was short at times (309 MB in the first read mix). That run was repeated with at least 894 MB free: p95 22 ms instead of 39 ms, 0 failed.
- A second is slow in the read mix now and then (7 of 180 seconds had a p95 over 150 ms), when a copy of the API reaches its CPU limit and has to pause.

## The app was the limit, not this PC

| Version storm, 85 followers a second | Before | After |
| --- | --- | --- |
| Reads, p50 / p95 | 518 / 2,495 ms | 3.2 / 7.4 ms |
| Bundle, p50 / p95 | 1,672 / 2,693 ms | 2.9 / 5.3 ms |
| CPU of each public API copy (limit 75 %) | 72 % and 72 % | 43 % and 20 % |
| Database queries a second | 1,152 | 419 |
| CPU of the PC | 53 % | 27 % |

"Before" is a 20-second run at 19:05, "after" the full minute with the same number of followers a second. In both the PC had CPU to spare and k6 used less than half a core; the API copies were at their
limit before. Every follower's request built the same bundle again, with 11 database reads one after the other. Now requests for the same new version share one build, and the reads run side by side.

**Cold start.** Read mix at 300 requests/s, 60 s, starting about 15 s after both copies of the public API restarted. Only the setting named in the row was changed:

| Setting | p95 | p99 | max | Not sent in time | Target |
| --- | --- | --- | --- | --- | --- |
| 0.75 CPU per copy (until now) | 198 ms | 487 ms | 1,277 ms | 44 | **missed** |
| **1.00 CPU per copy (new)** | 54 ms | 123 ms | 416 ms | 0 | met |
| 1.50 CPU per copy | 13 ms | 37 ms | 235 ms | 0 | met |
| 1.00 CPU, pool of 40 instead of 20 | 83 ms | 300 ms | 1,454 ms | 5 | met |

So `api-public` gets 1.00 CPU. Each row is one run; small differences between rows mean nothing, the one between 0.75 and 1.00 is clear. The main tables below were measured with the old 0.75, so they are
not flattered by the change.

## Limits found

- **300 cache misses/s while the API restarts** (`restart-api` with `RATE=300`, 1.00 CPU, outside the agreed sizes): no failed request, but p95 **802 ms**, max 3.2 s, slow for about a minute. In the seconds
  before the restart p95 was between 14 and 72 ms, after 3 s of warming up. 300 misses/s is the capacity goal of 01 §8 for the production server. It has **not** been shown here. So: no deploy at Friday or Eid peak times.
- **Database connections:** with the driver's log on, 20 of 20 connections of a copy were in use in many seconds of the 300/s run. After the cold start requests waited at most about 80 ms for one, during it up to
  0.8 s. The log itself costs CPU, so the real waits are shorter. The CPU ran out first.
- **Killing the worker** (power cut) sent 163 of 4,975 phones the same notification twice. Which ones had been sent was not yet written down. On the phone the second replaces the first without a sound
  (same `tag`, `renotify: false`). A normal restart doubled none.
- **Publishing while Redis is down** works, but its notification comes about 2 minutes late (146 s until all were sent): the sweeper looks for waiting jobs older than 2 minutes, as designed. One read took 4.3 s.

## Numbers

### Answers

| Test | Kind | Requests | p50 ms | p95 ms | p99 ms | max ms |
| --- | --- | --- | --- | --- | --- | --- |
| read-mix | read | 55217 | 4.8 | 38.6 | 107.5 | 619.1 |
| read-mix | write | 90 | 20.7 | 64.8 | 101.3 | 101.3 |
| read-mix | · versions | 26025 | 3.2 | 27.7 | 90.4 | 428.9 |
| read-mix | · bundle | 8612 | 7.6 | 53.9 | 152.2 | 619.1 |
| read-mix | · feed | 11238 | 6.6 | 49.9 | 116.7 | 509.4 |
| read-mix | · profile | 90 | 20.7 | 64.8 | 101.3 | 101.3 |
| read-mix | · item | 5043 | 6.3 | 51.1 | 133.5 | 393.7 |
| read-mix | · config | 1619 | 3.2 | 32.2 | 109 | 417.1 |
| read-mix | · ruqyah | 1062 | 4.6 | 36.6 | 127.8 | 297.7 |
| read-mix | · resolve | 1070 | 3.4 | 26.5 | 91.1 | 253.2 |
| read-mix | · needy | 548 | 4.3 | 30.7 | 101.7 | 141.7 |
| version-storm | write | 1 | 40.3 | 40.3 | 40.3 | 40.3 |
| version-storm | read | 17550 | 3.2 | 7.4 | 36.8 | 101 |
| version-storm | · notice | 1 | 40.3 | 40.3 | 40.3 | 40.3 |
| version-storm | · versions | 5040 | 3 | 5.7 | 54.9 | 91.6 |
| version-storm | · bundle | 5040 | 2.9 | 5.3 | 11.2 | 96.6 |
| version-storm | · feed | 5040 | 3.1 | 6 | 10.8 | 101 |
| version-storm | · item | 2430 | 5.7 | 9.7 | 46.4 | 100.6 |
| admin-burst | admin-read | 173 | 7.6 | 12.7 | 27.2 | 78.5 |
| admin-burst | write | 421 | 14.8 | 22.2 | 51 | 76.3 |
| admin-burst | · open timings | 173 | 7.6 | 12.7 | 27.2 | 78.5 |
| admin-burst | · timings | 173 | 13.6 | 20.1 | 32.2 | 54.1 |
| admin-burst | · notice | 164 | 17.2 | 34.4 | 63.8 | 76.3 |
| admin-burst | · profile | 84 | 12.7 | 16.8 | 25.9 | 25.9 |
| origin-misses | read | 6449 | 6.5 | 9.3 | 39.5 | 87.6 |
| origin-misses | · feed | 2048 | 6.8 | 9.2 | 39.6 | 82.8 |
| origin-misses | · bundle | 1969 | 7.6 | 10.2 | 45.1 | 87.6 |
| origin-misses | · item | 640 | 6.2 | 8.8 | 18.3 | 61.2 |
| origin-misses | · versions | 1792 | 3.7 | 4.8 | 35 | 60.1 |
| restart-api | read | 4014 | 6.8 | 9.7 | 45 | 126.2 |
| restart-api | · bundle | 1207 | 8 | 10.4 | 53.3 | 126.2 |
| restart-api | · feed | 1268 | 7 | 9.7 | 53.3 | 93.4 |
| restart-api | · versions | 1132 | 3.8 | 4.8 | 30.8 | 78.4 |
| restart-api | · item | 407 | 6.4 | 8.9 | 12.3 | 87.8 |

### Totals

| Test | Requests / s | Failed | Not sent in time | k6 limits | MongoDB connections (most) | by process | Queries / s | PC CPU mean / max | PC free memory (least) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| read-mix | 307.3 | 0 (0.000 %) | 0 | passed | 67 | worker 7, api-admin 8, api-public 44 | 819.5 | 36 / 88 % | 309 MB |
| version-storm | 292.5 | 0 (0.000 %) | 0 | passed | 66 | worker 7, api-public 44, api-admin 8 | 419.3 | 27 / 48.1 % | 733 MB |
| admin-burst | 19.8 | 0 (0.000 %) | 0 | passed | 43 | api-public 22, api-admin 8, worker 4 | 155.9 | 15.1 / 38.3 % | 758 MB |
| origin-misses | 53.8 | 0 (0.000 %) | 0 | passed | 51 | api-admin 8, worker 7, api-public 26 | 217.7 | 19 / 63.5 % | 478 MB |
| fan-out | 0 | 0 (0.000 %) | 0 | – | 44 | worker 7, api-admin 8, api-public 22 | 21.2 | 17.7 / 31.1 % | 812 MB |
| restart-api | 53.5 | 0 (0.000 %) | 0 | passed | 41 | worker 4, api-admin 8, api-public 21 | 215.4 | 18.4 / 32.2 % | 1064 MB |
| restart-redis | 53.9 | 0 (0.000 %) | 0 | passed | 50 | api-admin 9, api-public 27, worker 7 | 222.1 | 20.2 / 38 % | 1014 MB |
| restart-worker | 53.8 | 0 (0.000 %) | 0 | passed | 57 | worker 7, api-public 31, api-admin 9 | 228.5 | 22.3 / 56 % | 543 MB |
| kill-worker | 53.6 | 0 (0.000 %) | 0 | passed | 54 | api-public 31, api-admin 8, worker 7 | 223.3 | 21.5 / 44.7 % | 366 MB |
| publish-without-redis | 53.9 | 0 (0.000 %) | 0 | passed | 45 | worker 7, api-admin 8, api-public 23 | 90.8 | 14 / 29 % | 1070 MB |

### Containers

| Test | Container | CPU mean / max (% of a core) | Memory max MB | Loop lag p99: middle / worst second (ms) | Loop busy |
| --- | --- | --- | --- | --- | --- |
| read-mix | api-admin-1 | 3.2 / 33 | 127 | 0.3 / 39.3 | 0 % |
| read-mix | api-admin-2 | 4 / 39 | 135 | 0.4 / 49.6 | 1 % |
| read-mix | api-public-1 | 41.2 / 75.5 | 170 | 1.7 / 189.6 | 38 % |
| read-mix | api-public-2 | 51 / 77.3 | 169 | 2.6 / 166.7 | 49 % |
| read-mix | caddy-1 | 21.6 / 35.5 | 80 | – | – |
| read-mix | mongo-1 | 96.1 / 188.9 | 2120 | – | – |
| read-mix | redis-1 | 5.9 / 14.4 | 38 | – | – |
| read-mix | worker-1 | 2.3 / 22.3 | 177 | 0.3 / 8.8 | 1 % |
| read-mix | k6 | 28.2 / 50.7 | 112 | – | – |
| version-storm | api-admin-1 | 2.4 / 24.7 | 120 | 0.3 / 24 | 0 % |
| version-storm | api-admin-2 | 2.8 / 28.4 | 103 | 0.3 / 0.8 | 0 % |
| version-storm | api-public-1 | 43.4 / 66.9 | 173 | 1.4 / 81.2 | 39 % |
| version-storm | api-public-2 | 20.1 / 57 | 156 | 1.1 / 51.6 | 17 % |
| version-storm | caddy-1 | 19.4 / 29.8 | 82 | – | – |
| version-storm | mongo-1 | 42.2 / 98.5 | 2111 | – | – |
| version-storm | redis-1 | 5.5 / 10.2 | 38 | – | – |
| version-storm | worker-1 | 18 / 76.1 | 218 | 0.4 / 364.3 | 21 % |
| version-storm | k6 | 19.1 / 37.4 | 77 | – | – |
| admin-burst | api-admin-1 | 18 / 38.1 | 116 | 1.1 / 36.5 | 14 % |
| admin-burst | api-admin-2 | 2.9 / 26.4 | 146 | 0.4 / 36.3 | 0 % |
| admin-burst | api-public-1 | 1.9 / 21.9 | 113 | 0.3 / 6.4 | 1 % |
| admin-burst | api-public-2 | 1.8 / 21.6 | 122 | 0.3 / 0.7 | 0 % |
| admin-burst | caddy-1 | 2.4 / 4.6 | 74 | – | – |
| admin-burst | mongo-1 | 23.1 / 71.7 | 2095 | – | – |
| admin-burst | redis-1 | 1.9 / 5.9 | 35 | – | – |
| admin-burst | worker-1 | 5.9 / 18.3 | 196 | 0.7 / 1.4 | 4 % |
| admin-burst | k6 | 2.4 / 4.1 | 38 | – | – |
| origin-misses | api-admin-1 | 2.5 / 23.6 | 141 | 0.3 / 20.5 | 0 % |
| origin-misses | api-admin-2 | 2.7 / 23.1 | 144 | 0.3 / 0.7 | 0 % |
| origin-misses | api-public-1 | 10.2 / 49.5 | 154 | 0.4 / 49.9 | 7 % |
| origin-misses | api-public-2 | 16.6 / 47.8 | 171 | 1 / 58.6 | 13 % |
| origin-misses | caddy-1 | 4.9 / 7.4 | 69 | – | – |
| origin-misses | mongo-1 | 35.5 / 82.3 | 2108 | – | – |
| origin-misses | redis-1 | 1.8 / 6.5 | 37 | – | – |
| origin-misses | worker-1 | 2.1 / 16.9 | 192 | 0.3 / 0.8 | 0 % |
| origin-misses | k6 | 6.1 / 8.4 | 50 | – | – |
| fan-out | api-admin-1 | 3 / 22.2 | 115 | 0.3 / 0.5 | 1 % |
| fan-out | api-admin-2 | 1.9 / 21.5 | 102 | 0.4 / 0.8 | 0 % |
| fan-out | api-public-1 | 2 / 22.9 | 112 | 0.4 / 0.5 | 0 % |
| fan-out | api-public-2 | 1.9 / 21.8 | 122 | 0.4 / 0.6 | 0 % |
| fan-out | caddy-1 | 0.6 / 2.6 | 70 | – | – |
| fan-out | mongo-1 | 13.9 / 52 | 2113 | – | – |
| fan-out | redis-1 | 2.8 / 5.3 | 36 | – | – |
| fan-out | worker-1 | 53.1 / 79.3 | 213 | 98 / 259.2 | 69 % |

### Notifications

| Test | Phones | Job | Sent | Pruned | Failed | Lost | Doubled | Seconds |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| fan-out | 4975 | completed | 4975 | 0 | 0 | 0 | 0 | 12 |
| restart-redis | 4975 | completed | 4975 | 0 | 0 | 0 | 0 | 19.2 |
| restart-worker | 4975 | completed | 4975 | 0 | 0 | 0 | 0 | 22.1 |
| kill-worker | 4975 | completed | 4975 | 0 | 0 | 0 | 163 | 40 |
| publish-without-redis | 4975 | completed | 4975 | 0 | 0 | 0 | 0 | 146.4 |
| restart-api (24 Dec, last of five) | 4975 | completed | 4975 | 0 | 0 | 0 | 0 | 24.1 |

"Doubled" are extra copies of the same notification. The disturbed runs used a slower push service (200 to 600 ms), so that there was a middle to restart in.

### Requests while something restarts

| Test | Requests | Failed | Seconds with a failure | read p95 ms | read max ms |
| --- | --- | --- | --- | --- | --- |
| restart-api | 4014 | 0 | 0 | 9.7 | 126.2 |
| restart-redis | 3235 | 0 | 0 | 10 | 218.9 |
| restart-worker | 3226 | 0 | 0 | 10.3 | 139.9 |
| kill-worker | 4823 | 0 | 0 | 9.7 | 95.9 |
| publish-without-redis | 3232 | 0 | 0 | 8.9 | 4255.2 |

50 requests/s of cache misses ran beside each disturbance.

### The ten queries sent most often

| Process | Operation | Filter | Times | Plan | Index | Returned | Documents read | Keys read | p95 ms | Good |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| api-public | find v_pub_masjid_status | `{_id: {$in: […]}}` | 1287 | PROJECTION_SIMPLE › FETCH › IXSCAN | _id_ | 2 | 2 | 4 | 0 | yes |
| api-public | find v_pub_masjids | `{_id}` | 307 | LIMIT › PROJECTION_SIMPLE › FETCH › IXSCAN | _id_ | 1 | 1 | 1 | 0 | yes |
| api-public | find v_pub_library | `{_id: {$in: […]}}` | 280 | PROJECTION_SIMPLE › FETCH › IXSCAN | _id_ | 4 | 4 | 7 | 1 | yes |
| api-public | find v_pub_items | `{masjid_id, audience: {$in: […]}}` | 217 | LIMIT › PROJECTION_SIMPLE › FETCH › IXSCAN | feed_status | 31 | 31 | 31 | 1 | yes |
| api-public | find v_pub_contacts | `{masjid_id}` | 174 | SORT › PROJECTION_SIMPLE › FETCH › IXSCAN | masjid_status_audience_sort | 2 | 2 | 2 | 1 | yes |
| api-public | aggregate v_pub_beneficiaries | `[{$match: {masjid_id}}, {$group: {_id, n: {$sum}}}]` | 174 | GROUP › SORT › FETCH › IXSCAN › project › group › sort › filter › nlj › ixseek › limit › seek | masjid_status_funded | 0 | 0 | 0 | 3 | yes |
| api-public | aggregate v_pub_ruqyah | `[{$match: {masjid_id}}, {$group: {_id, n: {$sum}}}]` | 174 | GROUP › SORT › PROJECTION_DEFAULT › FETCH › IXSCAN › project › group › sort › filter › nlj › ixseek › limit › seek | masjid_status_category_sort | 2 | 4 | 4 | 2 | yes |
| api-public | find v_pub_payment_profiles | `{masjid_id}` | 174 | PROJECTION_SIMPLE › FETCH › IXSCAN | one_per_masjid | 0 | 0 | 0 | 2 | yes |
| api-public | find v_pub_items | `{masjid_id, type, campaign.status}` | 174 | LIMIT › PROJECTION_SIMPLE › FETCH › IXSCAN | feed_type | 0 | 0 | 0 | 1 | yes |
| api-public | find v_pub_special_timings | `{masjid_id, date: {$gte}}` | 174 | PROJECTION_SIMPLE › SORT › FETCH › IXSCAN | masjid_date | 1 | 1 | 1 | 1 | yes |

## Charts

![Read mix](evidence/PHASE_09_T9.2_load/read-mix.svg)

![Version storm](evidence/PHASE_09_T9.2_load/version-storm.svg)

![Admin write burst](evidence/PHASE_09_T9.2_load/admin-burst.svg)

![Origin misses](evidence/PHASE_09_T9.2_load/origin-misses.svg)

![API copies restarted one by one](evidence/PHASE_09_T9.2_load/restart-api.svg)

![Notifications, undisturbed](evidence/PHASE_09_T9.2_load/push_fan-out.svg)

![Notifications, Redis restarted](evidence/PHASE_09_T9.2_load/push_restart-redis.svg)

![Notifications, worker restarted](evidence/PHASE_09_T9.2_load/push_restart-worker.svg)

![Notifications, worker killed](evidence/PHASE_09_T9.2_load/push_kill-worker.svg)

![Notifications, published while Redis was down](evidence/PHASE_09_T9.2_load/push_publish-without-redis.svg)

## Next

- **On the real server (owner's go: O94):** a short run on staging for the database's network time, the CDN hit ratio and the server's own processor.
- **Before a launch beyond the pilot:** the full-size run with k6 on another machine.
