# Restore drill on the local database (T9.5)

23 Dec 2026, on the development PC, with `pnpm drill:restore` (`scripts/restore-drill.ts`).

**What this proves:** the dump → restore → check procedure works, and a restored copy passes the migrations, the schema check
and the integrity checks. **What it does not prove:**

- **The Atlas point-in-time drill still has to be done.** It restores a production backup to a chosen minute into a scratch
  cluster, with Atlas's own tools instead of `mongodump`. It needs the production cluster with Continuous Cloud Backup (owner, O85, O86).
- **The times say nothing about production.** The local database holds only the test seed (a few hundred documents).

## Steps

1. `mongodump` of the development database, inside the local container, to a file outside the repository.
2. `mongorestore` into a new database `mc_restore_drill_<time>` on the same local MongoDB.
3. Content: MongoDB's own hash of every collection (`dbHash`) and every view definition, copy against source. The source is
   read before and after the dump, so a collection the running app wrote to meanwhile is listed as such, not as a failure.
4. Migrations (nothing may be left to apply) and the schema check (validators, indexes, views).
5. The `counters-reconcile` check: stored counters against the documents they count, and dangling references.
6. The scratch database and the dump are deleted, also after a failure.

It refuses any address but this PC, a Docker engine that is not local, a dump folder inside the repository, and it can drop
only a database with a drill name (tests: `packages/db/test/reconcile.int.test.ts`).

## Result

| Step | Seconds |
|---|---|
| dump | 0.2 |
| restore | 1.9 |
| content check | 0.1 |
| migrations | 0.0 |
| schema check | 0.1 |
| counters and references | 0.1 |
| clean-up | 0.1 |
| **all** | **2.4** |

- Started: 2026-12-23T04:26:54.042Z. Source `masjid_connect_dev`, scratch copy `mc_restore_drill_20261223042654` (deleted), dump 48 KiB (deleted).
- Collections: 36, documents: 437, views: 14.
- Same content (MongoDB `dbHash`): 36 collections. Written to by the running app during the dump, so not comparable: none. Missing or different: none.
- Migrations: 0 applied, 33 already in the copy. Schema check: no drift.
- `counters-reconcile` dry run on the copy: no wrong counter, no dangling reference (source: 0 in total).
- Result: **PASS**

| Collection | Documents |
|---|---|
| _migrations | 33 |
| admin_invites | 18 |
| admin_push_subscriptions | 0 |
| admin_sessions | 18 |
| admin_users | 18 |
| ameen_counters | 2 |
| ameens | 2 |
| app_settings | 1 |
| audit_log | 162 |
| beneficiaries | 4 |
| beneficiary_amount_history | 0 |
| campaign_amount_history | 0 |
| chanda_weeks | 6 |
| content_library | 21 |
| device_follows | 1 |
| devices | 1 |
| grievance_seq | 0 |
| grievances | 0 |
| items | 52 |
| legal_orders | 0 |
| masjid_admins | 5 |
| masjid_contacts | 6 |
| masjid_registrations | 0 |
| masjid_stats | 4 |
| masjid_timings | 8 |
| masjids | 8 |
| notice_templates | 18 |
| notification_jobs | 4 |
| payment_live | 1 |
| payment_profiles | 5 |
| push_quota_usage | 4 |
| reports | 0 |
| ruqyah_entries | 10 |
| special_timings | 7 |
| stats_snapshots | 0 |
| webauthn_credentials | 18 |
