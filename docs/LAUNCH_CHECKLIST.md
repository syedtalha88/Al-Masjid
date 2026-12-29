# Launch checklist (PHASE_09 T9.9)

> Started 24 Dec 2026. A box is ticked only with its proof beside it. "Waits for" names the owner task ([list](../owner/MY_PENDING_TASKS.md)), follow-up (F…, [PROGRESS](PROGRESS.md)) or decision (#…, [DECISIONS](DECISIONS.md)).
> **Part A** must be complete before the first pilot masjid uses the live app. **Part B** comes on top before everybody may use it.
> A tick from staging does not count for a line that says "production".

## Part A — before the pilot (2–3 masjids)

### A1. Security (Claude Code proves, you sign)

- [x] ASVS level 2 checklist and abuse tests written, both run on the local stack (24 Dec 2026), findings fixed or accepted — [checklist](security/ASVS_L2_CHECKLIST.md), [abuse tests](security/ABUSE_TESTS.md)
- [ ] Its open lines (§18) closed: full ZAP scan and the manual abuse tests on staging — waits for: O107 · header grades A+ on production — waits for: O105
- [x] Security review of the **whole** code: no HIGH; every MEDIUM and LOW found is fixed (29 Dec 2026, #265, #266, #269, #270). What is changed after that needs a review of its own
- [ ] CI completely green on the commit that goes live — run: …
- [ ] The nightly run on `main` completely green, no open issue "Nightly checks are failing" — F104; it also looks at production — F103
- [ ] Two-step login on every account of yours — waits for: O109
- [ ] The bayan player runs with the extra protection (`sandbox`), or its absence is accepted — F72, waits for: O108
- [ ] Production set up, `check.sh` 0 FAIL, `--verify-roles` PASS, `--check-schema` matches — [guide](runbooks/PRODUCTION_SETUP.md), waits for: O105
- [ ] Production smoke test complete (13 lines, [template](phases/_REPORT_TEMPLATE.md)) — waits for: O105
- [x] The live build refuses legal texts that the lawyer or a translator hasn't approved, Turnstile's test key, and staging addresses — `packages/i18n/src/legal.test.ts`, `packages/shared/src/env.test.ts`. Until 24 Dec 2026 a machine translation could pass; fixed. Other values copied from staging: found by `check.sh` or by you, see the [guide](runbooks/PRODUCTION_SETUP.md), part 4
- [ ] Production keys are all new, offline copy made, signing key only in GitHub — waits for: O105, O89
- [ ] Super Admin with two passkeys on two devices, and a backup person — waits for: O41 (production: O105)
- [ ] Changing keys practised once — waits for: O91
- [ ] Decided: one server for both (pilot: yes, 25 Dec 2026, #245), Cloudinary for production, repository public or private — waits for: O104 (#243), O40
- [ ] **Signed by the owner:** name of the version, date

### A2. Legal (you and your lawyer)

- [ ] Privacy, terms, content policy, grievance page and undertaking reviewed; Hindi, Urdu, Telugu by a person — waits for: O55
- [ ] Legal list, stage B, done — waits for: O34 ([list](../owner/LEGAL_THINGS_I_NEED_TO_DO_MYSELF.md))
- [ ] Grievance Officer with name, e-mail and address in the live app, reachable every day — waits for: O33
- [ ] Urgent complaints through the contact form: decided and built — waits for: O79 (#222)
- [ ] Paperwork of each pilot masjid: authorization letter, UPI proof, signed undertaking — waits for: O34 (B3)
- [ ] Quran, hadith and duas: licensed and checked by a scholar, imported on production — waits for: O32, O63, O73
- [ ] Notice templates and app texts checked by translators — waits for: O30, O31
- [ ] CERT-In contact saved, 6-hour rule read — waits for: O34 (B7), O90
- [ ] **Signed by the owner:** date, name of the lawyer's letter

### A3. The app works and somebody watches

- [x] Phases 00, 01 and 02 accepted by the owner — [reports](reports/)
- [ ] Phases 03 to 08 tested by the owner on real phones — waits for: O26, O28, O29, O38, O49 to O51, O54, O56 to O58
- [ ] Errors reach you: Sentry with e-mail — waits for: O6, O52
- [ ] Somebody notices when it is down: uptime monitor on the production addresses — waits for: O84
- [ ] The server watches itself and sends alerts — built and tested in CI; on the server since 25 Dec 2026 (O83); alerts to your phone: O45
- [ ] Alerts too when the CPU is too busy, somebody logs in to the server, or many notifications fail — F89: built (#269); CPU and login on the server with O114
- [x] Urdu notices that start with a time show their words in the right order — F99
- [x] Reports: the language switch on a report card works — F106
- [x] Admins who need help see the support number — F78
- [x] While the database is down, admins see a read-only notice (T9.5 asks for it) — F88
- [ ] Old versions are removed from the server, so its disk doesn't fill up — F87: built, on the server with O114
- [ ] Restart and rollback of the live app never refuse because staging got newer server scripts, or the way around it is practised — F102: built, on the server with O114
- [x] Whole code reviewed for security, findings fixed — #265, #266
- [ ] Stored texts checked once for UPI IDs that don't belong to the masjid — waits for: O115
- [ ] Database backup to any minute is on, for production — waits for: O85
- [x] Restore tried with a local copy — [drill](reports/DRILL_2026-12-23_LOCAL_RESTORE.md)
- [ ] Restore tried on Atlas — waits for: O86
- [x] Emergency pages written, every step doable without code knowledge — [index](runbooks/README.md)
- [ ] Emergency pages read, contact card on paper, incident text translated — waits for: O90
- [ ] Offline copy of the server's settings opens with the key on the stick — waits for: O87, O89
- [ ] Quick-start guide for masjid admins approved — waits for: O76

## Part B — before the public launch (on top of part A)

### B1. Security

- [ ] Independent penetration test, findings fixed — waits for: O42
- [ ] One server or two decided again, with what the pilot showed — #245
- [ ] Server rebuilt from nothing in a drill, with the time — waits for: O88
- [ ] Alerts complete — F89: built (#269), on the server with O114; app errors by Sentry (O6, O52)
- [ ] After a break-in: live data can be compared with a copy by command — F96
- [x] Tests and previews left over from Phase 8 — F105 (#263), F107, F108
- [ ] Automatic check on staging that a removed post is gone — F76, waits for: O116
- [ ] HSTS preload: decided yes or no (hard to undo; not needed for the launch) — O106
- [ ] **Signed by the owner:** date

### B2. Legal

- [x] Admins can see their own data and ask for their account to be deleted (`docs/05` §4 promises it) — F84, 25 Dec 2026
- [ ] Decided with the lawyer: when the name and number of an admin who asked are deleted — O111
- [ ] Texts still right after the pilot (new services, new data?) — lawyer
- [ ] Google Play: Data safety form equals what the app does — waits for: O102
- [ ] **Signed by the owner:** date

### B3. Speed, access, store, pilot

- [ ] Speed signed off: cheap phone measured, opening a masjid inside the limit, database connections decided — [report](reports/PERF_T9.3.md), waits for: O96, F98 (connections: decided, #235)
- [ ] Load measured on the real server with Cloudflare — [local report](reports/LOAD_T9.2.md), waits for: O94
- [x] Large letters, contrast, focus and screen reader checked automatically — [report](reports/A11Y_T9.4.md)
- [ ] Screen reader and large letters on real phones — waits for: O80 (#226), O81
- [ ] Android app: installs, links open in it, notifications arrive, no address bar — waits for: O97 to O101
- [ ] Closed test done, store page approved — waits for: O102, O103
- [ ] Pilot feedback read, everything serious fixed — waits for: the pilot (O78)
- [ ] `almasjids.com` without `app.` leads to the app — with O106 or earlier
- [ ] **Signed by the owner:** date. Then the launch may start.
