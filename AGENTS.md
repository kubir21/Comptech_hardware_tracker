<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Comptech Field Tracker

PWA for 5 hardware engineers and 1-2 admins. Proves arrival (GPS + live photo), captures delivery or
repair completion (WhatsApp OTP or signature), and sends a Comptech PDF receipt. Source spec:
`Comptech-Field-Tracker-Spec.md` (kept outside the repo). Build plan: Phases 1-5, see "Status".

## Commands
- `pnpm dev` / `pnpm build` / `pnpm start` (binds 127.0.0.1, expects Nginx in front)
- `pnpm typecheck`, `pnpm lint`, `pnpm test` (tests only ever touch `comptech_field_test`)
- `pnpm db:generate` (new migration from schema.ts), `pnpm db:migrate`
- `pnpm user:create --name X --phone N --role admin|engineer` (CLI-only user management)
- `pnpm seed:dev` (local accounts; refuses non-localhost databases)
- Scripts and the worker run with `tsx --conditions=react-server` so `server-only` imports resolve.

## Decision log
- 2026-11-30: `cacheComponents` is OFF. Every screen is per-user and request-time, and a cached
  session lookup would delay disabling a user. Sessions are random tokens hashed in Postgres,
  checked on every request (no auth library).
- 2026-11-30: Server actions for login, logout and job creation (Next checks their Origin).
  Route handlers (photo uploads, later phases) must call `isSameOrigin()` explicitly.
  Behind Nginx, forward `Host` and `X-Forwarded-Host` unchanged or server actions are rejected.
- 2026-11-30: Login throttle is in memory, valid only while exactly one app process runs.
- 2026-11-30: Authorisation lives in `src/lib/jobs.ts` and `requireUser()`, never only in a proxy.
  An engineer asking for another engineer's job gets the same 404 as a missing job.
- 2026-11-30: Maps links: only `!3d/!4d` pins and `q=lat,lng` style parameters are trusted. `@lat,lng`
  is the map centre, so the admin must confirm it. Short links are fetched only for allowlisted
  Google hosts over HTTPS, with a hop and time limit.
- 2026-11-30: Planned changes from the spec (approved with the plan): server burns the photo
  watermark; in-app camera with `capture` input as a recorded fallback; low GPS accuracy is flagged
  but never blocks; outbox gets `sending` and `uncertain` states; OTP text is encrypted while
  queued; photos, signatures and PDFs are backed up off-server, not just the database.
- 2026-11-30: GPS can be spoofed and browsers cannot detect it. Results are evidence, not proof.
- 2026-11-30: No service worker. The manifest alone gives Add to Home Screen and avoids stale screens.
- pnpm 11 blocks unreviewed install scripts. `pnpm-workspace.yaml` denies esbuild, sharp and
  unrs-resolver explicitly (prebuilt binaries are used instead).

## Dependencies (why each exists)
- `drizzle-orm`, `drizzle-kit`, `pg`: typed SQL with committed migrations on a small droplet.
- `zod`: validate form and request input.
- `server-only`: fail the build if server code is imported into client bundles.
- `sharp`: validate, re-encode, strip EXIF and watermark photos on the server.
- `signature_pad`: smooth finger-drawn signature capture on the engineer's phone.
- `vitest`: unit and database tests. `tsx`: run the worker and scripts without a build step.
- `pdfkit`: PDF receipts without a headless browser (RAM on a 2 GB droplet). `@types/pdfkit` for types.

- 2026-11-30 (Phase 2): The arrival time is the server clock, taken once per request and used for both
  the watermark and the database row. Check-in goes through `POST /api/jobs/[id]/arrive` (multipart,
  Origin-checked). Photos are validated, EXIF-rotated, stripped of metadata, resized to 1280 px,
  watermarked and re-encoded to about 150 KB on the server. Distance is recomputed on the server.
- 2026-11-30 (Phase 2): The arrival is recorded under a row lock, so a double tap or two devices create
  one proof, one file and one alert; the loser returns the saved proof. The file is written before the
  transaction and deleted if it fails. Admins and other engineers cannot check in (plain 404).
- 2026-11-30 (Phase 2): Proof files are served only by `GET /api/jobs/[id]/files/[kind]` after the same
  ownership check as the job page (`kind` is picked from a fixed list; never a path in the URL).
  New kinds are added in that file when their phase stores the column.
- 2026-11-30 (Phase 2): Watermark font is DejaVu Sans (`assets/fonts`, free licence, copied from the
  `dejavu-fonts-ttf` package) instead of the Noto Sans in the plan, because it was available and
  covers the Latin text we print. First render per process costs about 1.3 s, then about 85 ms.
- 2026-11-30 (Phase 2): GPS is read by watching for up to 20 s and keeping the most accurate fix; a
  reading older than 3 minutes is refreshed at submit. Poor accuracy (over 150 m) flags but never blocks.
- Deploy notes (Phase 5): Nginx `client_max_body_size` must be at least 9m for photo uploads, and the
  droplet needs `assets/fonts` shipped with the release.

- 2026-12-01 (Phase 3): Customer confirmation is a WhatsApp OTP or a signature (always available).
  The engineer is the party who gains from a faked confirmation, so the code goes only to the client
  number the ADMIN entered, the engineer never sees it, and guessing is capped: 4 digits, 10 minute
  expiry, 5 attempts per code (spent by one atomic UPDATE before comparing), 60 s between sends,
  3 sends per job. Worst case for a cheating engineer is 15 guesses (0.15%).
- 2026-12-01 (Phase 3): Only an HMAC of (jobId, code) is stored (`OTP_SECRET`). The queued WhatsApp
  text is AES-256-GCM encrypted (`OUTBOX_KEY`, `src/lib/outbox-crypto.ts`). A new code, a verified
  code and a completed job all move unsent OTP rows to `cancelled` and wipe the text.
- 2026-12-01 (Phase 3): `POST /api/jobs/[id]/complete` needs the job `arrived`, a verified OTP already
  on the proof or an uploaded signature, a receiver name, and a fresh watermarked photo. It runs under
  a row lock, so a double submit completes once. After completion the engineer has no code path that
  changes the job. Completion GPS is recorded and shown (distance from site) but not pass/fail.
- 2026-12-01 (Phase 3): Signatures are validated as real PNGs, size and pixel limited, rejected when
  blank or a single dot, then flattened onto white (800 px wide) before storage.
- Phase 4 worker contract (do not break): decrypt rows with `messageEncrypted = true` using
  `decryptMessage`; skip rows past `expiresAt`; clear the text after the final attempt or expiry;
  never auto-resend an `uncertain` OTP (the engineer requests a new code or uses a signature);
  never show OTP text in any admin screen.
- Deploy notes (Phase 5): production needs its own `OTP_SECRET` (openssl rand -hex 32) and
  `OUTBOX_KEY` (openssl rand -base64 32). Rotating `OTP_SECRET` voids any outstanding code.

- 2026-12-05 (Phase 4): Receipts are built by the worker, never in the completion request, so a PDF
  failure cannot undo or slow a completion. File first, then one transaction under the proof row lock
  saves `pdf_path` and queues `receipt_admin` (every active admin) and `receipt_customer`; a losing
  run deletes its file. Business details live in `src/lib/company.ts`; null fields (GSTIN, footer,
  address, phone, email) are not printed. Receipt logo: `assets/receipt/logo.png` (from Comptech).
- 2026-12-05 (Phase 4): Worker (`worker/index.ts`, `pnpm worker`) holds a Postgres advisory lock, so a
  second copy exits. Loop every 2 s: expire stale rows, build receipts (5 min backoff per failed job),
  claim one row at a time (`FOR UPDATE SKIP LOCKED`, OTPs first, claim commits before wacli runs),
  2 s gap between sends. Rows left in `sending` by a crash become `uncertain` on start.
- 2026-12-05 (Phase 4): wacli outcomes (checked against wacli docs, Dec 2026): JSON `sent: true` is
  sent; a recognised pre-send refusal (not authenticated, media roots, unknown flag, ...) is retried
  with backoff 30 s, 2 m, 10 m, 30 m up to 5 attempts; anything else, including timeouts, is
  `uncertain` and waits for an admin. Args are `--flag=value` via execFile; PDFs go as named
  documents (`Comptech-CMP-YYYY-NNNN.pdf`). `WACLI_MEDIA_ROOTS` is set to `DATA_DIR` for each call.
- 2026-12-05 (Phase 4): Admins see a banner when the worker has not beaten for 60 s, WhatsApp is not
  linked, or messages failed or are uncertain; `/admin/messages` offers Send again (new row, new
  dedupe key, original cancelled) and Dismiss. OTPs can only be dismissed. Only fixed notice codes
  travel in the redirect URL. Receipt download: `GET /api/jobs/[id]/files/receipt` (attachment).
- 2026-12-05: Receipt copy states measurements, not verdicts ("701 m, beyond the 150 m on-site limit",
  never "Flagged"), shows map coordinates instead of raw URLs, and the customer's WhatsApp caption is a
  short plain message ("Hello ..., We finished the ... Thanks, Comptech Enterprises"). Reviewed with
  the ai-slop and humanizer skills over several passes.
- Deploy notes (Phase 5): the `sync --follow` process also needs `WACLI_MEDIA_ROOTS=<DATA_DIR>`, and
  must run as the same Linux user as the worker. Set `WACLI_BIN` to the pinned binary. Production
  admin accounts must exist before go-live (`pnpm user:create`), since alerts go to active admins.

## Deferred (not rejected)
- "Reports, dashboards and anything extra would come after the MVP."
- Pricing and government/DPDP work: "remove anything related to pricing and government later".
  The app stores customer phones, locations, photos and signatures, so DPDP needs a review before
  wider rollout (main duties start 13 May 2027).
- Saved clients picker (the `clients` table exists; the spec calls it an optional time-saver).
- Offline check-in, official WhatsApp Business API, user management UI, Hindi/Punjabi text on
  receipts and watermarks, native apps.

## Status
- Phase 4 (receipts and WhatsApp worker): built and verified locally (tests incl. a fake wacli binary
  for argument safety and outcome handling, worker run against the dev database with the log driver,
  receipts checked by eye, admin banner, resend and dismiss in the browser).
- 2026-12-05: Real WhatsApp verified from this Mac. wacli 0.26.1 (darwin_arm64 release, sha256 matched
  checksums.txt, notarized by OpenClaw Foundation) at `~/.local/opt/wacli/0.26.1/wacli`, store
  `~/.wacli`, paired to the Comptech sender number with `auth --history-days 1`. Sent to the admin number: one
  direct test text, then through the worker with `sync --follow` running (delegated sends): one text
  and one PDF document, both `sent` with provider ids. Real JSON shape:
  `{"success":true,"data":{"sent":true,"id":"3EB0...","to":"...@lid"},"error":null}`; auth status
  `data.authenticated`. Admin confirmed all 3 arrived on their phone. NOT verified: the
  production server, which needs its own install and pairing (do not copy `~/.wacli` across).
- Phase 1 (foundation, login, jobs): done and verified locally. Real WhatsApp test done 2026-12-05.
- Phase 3 (completion proof): built and verified locally (tests, HTTP checks, browser flow with
  simulated GPS and camera, OTP and signature paths). The WhatsApp message is queued but never sent
  yet (Phase 4), so the OTP was read by decrypting the queued row. NOT verified on a real phone: finger
  signing on a touch screen, and a real WhatsApp delivery of the code.
- Phase 2 (arrival proof): built and verified locally (tests, HTTP checks, browser flow with simulated
  GPS and camera). NOT yet verified on a real Android phone or iPhone over HTTPS: real GPS accuracy,
  the camera permission flow, Add to Home Screen, and the file-picker fallback.
- Received from Comptech (2026-12-05): WhatsApp sender number and admin number (both end in 6612;
  full numbers kept out of this public repo; admin name not given yet), company name "Comptech Enterprises",
  receipt logo. GSTIN and footer: "leave a placeholder", to be shared later. Engineer numbers: "will
  be shared later when absolutely necessary".
- Waiting on Comptech: GSTIN, receipt footer, admin name, engineer names and numbers, the real UI
  file (the `index.html` found in Downloads is a 155-byte generic page, not the design), droplet and
  DNS for `field.comptech.in`, an off-server backup location, an Android phone and an iPhone.
