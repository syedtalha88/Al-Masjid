# O8 — Turnstile switch-over on staging (15 Dec 2026)

Owner task O8 (`owner/MY_PENDING_TASKS.md` → "O8 — step by step"). Order: the apps get the real site key first, the
API servers get the real secret only after that (a real secret with the test site key would refuse every phone).

1. Widget "Masjid Connect staging": hostname `app-staging.almasjids.com` (only the musalli app uses Turnstile),
   mode Managed — checked by the owner, unchanged.
2. GitHub environment `staging` → variable `VITE_PUBLIC_TURNSTILE_SITE_KEY` = `0x4AAAAAAFch5ViHreqwA9Mu` (public).
3. This commit on `main` triggers CI → "Release to staging" → the web image is rebuilt with the real site key.
4. Then the owner puts the secret into `TURNSTILE_SECRET` of `api-public.env` and `api-admin.env` and restarts.
