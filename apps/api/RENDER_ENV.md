# Render production env for `apps/api`

## Service settings (Root Directory = `apps/api`)

Typical commands:

- **Build:** `npm ci && npm run build`
- **Start:** `npm start` (`node dist/index.js`)

`postinstall` runs `scripts/ensure-puppeteer-chrome.mjs`, which installs Chrome into
`apps/api/.cache/puppeteer` (`PUPPETEER_CACHE_DIR`). On Render (`RENDER=true`) / production
this step **hard-fails** if Chrome cannot be installed or resolved — do not deploy a broken PDF engine.

Optional override (not required when postinstall succeeds):

- `PUPPETEER_EXECUTABLE_PATH` — absolute path to Chrome/Chromium
- `CHROMIUM_PATH` — same, alternate env name
- `PUPPETEER_CACHE_DIR` — defaults to `<api cwd>/.cache/puppeteer`
- `NODEXPRO_REQUIRE_PDF_BROWSER=1` — force hard-fail even outside Render
- `NODEXPRO_ALLOW_MISSING_PDF_BROWSER=1` — emergency escape hatch (not for normal prod)

NodexPro Drive installer (optional overrides; defaults are the public GitHub Release):

- `NODEXPRO_DRIVE_INSTALLER_URL` — zip URL. Default: `https://github.com/NodexPro/nodexpro/releases/download/nodexpro-drive/NodexProDriveSetup.zip`
- `NODEXPRO_DRIVE_INSTALLER_SHA256` — pin the published zip. Default is the SHA in `drive-installer.manifest.ts`
- `NODEXPRO_DRIVE_PAYLOAD_DIR` — local folder with `NodexProDrive.exe` + `install.ps1` (dev only)
- `NODEXPRO_DRIVE_DISABLED` — exact `1` / `true` kill switch

The Windows PE is **not** stored in git. Render Root Directory `apps/api` fetches the hashed GitHub Release on first download.

## Required env

Set these environment variables in Render for production deploy:

- `NODE_ENV=production`
- `PORT` (provided by Render automatically; backend reads `process.env.PORT`)
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `CLIENT_DATA_ENCRYPTION_KEY`
- `CORS_ALLOWED_ORIGINS=https://app.nodexpro.com,https://nodexpro.com,https://nodexpro.vercel.app`
- `CORS_ALLOW_CREDENTIALS=false`
- `PLATFORM_OWNER_EMAIL=marinator.321@gmail.com` (single platform owner; use a different email for org/tenant users)
- `PLATFORM_OWNER_PHONE` (SMS OTP for owner password recovery)
- `PLATFORM_OWNER_PASSWORD_HASH` (optional legacy)

DocFlow invite delivery / email provider (only if used in production):

- `TWILIO_ACCOUNT_SID`
- `TWILIO_AUTH_TOKEN`
- `TWILIO_FROM_NUMBER`

Phase 5 containment kill switch (Render → nodexpro → Environment):

- `SECURITY_CONTAINMENT_ENABLED` — optional. Exact value `true` enables automatic containment enforcement.
- If the variable is missing, empty, `false`, or any other value, enforcement stays **disabled**.
- Detection, incident logging and security-alert notifications continue while enforcement is off.
- Existing containment rows remain stored; they are not enforced until the switch is `true`.
- This does not disable login, RBAC, tenant isolation or ordinary authorization.

Emergency disable (no UI required):

1. Render → service `nodexpro` → Environment.
2. Set `SECURITY_CONTAINMENT_ENABLED=false` or delete the variable.
3. Save and wait for the service restart.
4. Confirm `GET /api/v1/health` is healthy. Owner Security will show containment enforcement disabled.

Edge / WAF (do not set EDGE_PROTECTION_VERIFIED until DNS and live rules are confirmed):

- `CLOUDFLARE_ORIGIN_PROTECTION` — exact `true` rejects requests without the origin-pull secret. Health stays open for Render.
- `CLOUDFLARE_ORIGIN_PULL_SECRET` — shared secret added by the Cloudflare Transform Rule. Direct `nodexpro.onrender.com` bypass is then rejected.
- `EDGE_PROTECTION_VERIFIED` — exact `true` only after Owner confirms WAF is live on both `www.nodexpro.com` and the API hostname. The API never self-claims WAF is active.

Document malware scanning (fail closed only when required):

- `DOCUMENT_MALWARE_SCAN_REQUIRED` — exact `true` rejects uploads when ClamAV/HTTP scanner is missing or down.
- `CLAMD_HOST` / `CLAMD_PORT` — ClamAV daemon. Or `DOCUMENT_SCAN_URL` for an HTTP scanner that returns `{ "infected": boolean }`.
- Unset required flag: content guard still runs; files are stored as `not_configured` and are never labeled malware-free.
- `DOCUMENT_DIRECT_UPLOAD_ENABLED` — exact `true` only after Storage, the scanner, and the document worker lifecycle are confirmed. Absence keeps Document Hub on the existing JSON upload path so files remain usable. Enabling also probes ClamAV (`zPING`) or the HTTP scanner; a missing live response keeps direct upload off.
- `DOCUMENT_PROCESSING_WORKER_MODE` — `embedded` (default, in-process interval), `standalone` (API does not scan; run `npm run start:document-worker`), or `disabled` (HTTP cron `/api/v1/documents/internal/processing/run` only). Jobs are claimed with a SQL lock so two processes cannot scan the same session.
- `CLIENT_SECURE_DOCUMENT_INTAKE_ENABLED` — exact `true` opens client document collection only when the `nx_document_scanner` heartbeat is fresh, clamd is ready, and virus signatures are current. Default off: Email keeps `/mail` compose, no upload credentials, no office intake controls. Heartbeat is never a clean verdict.
- `SCANNER_WORKER_TOKEN` — dedicated scanner gateway secret on the API. Not `service_role`, not the JWT secret, not postgres. The VPS presents `Authorization: NxScanner <token>`.
- `SCANNER_API_BASE_URL` — HTTPS API origin used only on the scanner VPS (`npm run start:scanner-worker`).
- `CLAMD_SOCKET` — preferred local Unix socket (`/run/clamav/clamd.ctl`). Public clamd is forbidden. Intake minting does not TCP-probe clamd from the API.
- `CLIENT_SECURE_INTAKE_SYNTHETIC_FIXTURES` — non-production only. Combined with `CLIENT_SECURE_INTAKE_SYNTHETIC_SHA256` allowlist, lets isolated tests complete the upload path for known fixture hashes. Unknown bytes stay quarantined. Ignored when `NODE_ENV=production`. Production owner testing uses one office-authorized client on the existing Client Operations card (annual / capital received folder), a built-in SHA-256 allowlist, and `clients.owner_authorized_intake_test`. It does **not** set `CLIENT_SECURE_DOCUMENT_INTAKE_ENABLED` and does not add a Platform Owner Intake Test UI. Synthetic verdicts are never a live antivirus result. Extra hashes may be appended via `CLIENT_SECURE_INTAKE_SYNTHETIC_SHA256` and still apply only to allowlist jobs.
- `DOCUMENT_STORAGE_BACKFILL_ENABLED` — exact `true` allows `POST /api/v1/documents/internal/storage-backfill` with `{ "apply": true }` to recompute `office_storage_usage`. Default is dry-run / no write. Do not run against production until confirmed.

Re-enable only after explicit Owner approval:

1. Set `SECURITY_CONTAINMENT_ENABLED=true`.
2. Save and wait for restart.
3. Confirm Owner Security shows containment enforcement enabled.

Independent diagnostics (Cloudflare R2, not PostgreSQL, not Render disk):

- `DIAGNOSTICS_R2_ACCESS_KEY_ID`
- `DIAGNOSTICS_R2_SECRET_ACCESS_KEY`
- `DIAGNOSTICS_R2_ENDPOINT` — Cloudflare R2 S3 API. EU bucket: `https://<accountid>.eu.r2.cloudflarestorage.com` (not the global host, not `nodexpro-backups`, not a virtual-hosted bucket URL)
- `DIAGNOSTICS_R2_BUCKET` — must **not** be `nodexpro-backups` and must not contain `backup`
- `DIAGNOSTICS_R2_PREFIX` — default `diagnostics`
- `DIAGNOSTICS_WEB_URL` — public Web origin to probe (default: first `CORS_ALLOWED_ORIGINS` entry)
- Owner accident/recovery email uses existing Resend key plus a **separate** from address: `RESEND_API_KEY`, `PLATFORM_OWNER_EMAIL`, `RESILIENCE_ALERT_FROM`. Do **not** reuse `EMAIL_FROM` / `INVITE_FROM_EMAIL` (those stay invitation/client mail). Direct HTTPS to `api.resend.com`. Not PostgreSQL. Not the client invite path.
- Credentials must **not** reuse `R2_ACCESS_KEY_ID` (backup engine). Create a separate R2 API token limited to the diagnostics bucket.
- Step-by-step: `docs/resilience/00b-r2-setup.md`
- If R2 is unset, history is `unavailable`. JSONL / `%TEMP%` / API local disk are not used.

Admission (multi-instance):

- `RESILIENCE_API_INSTANCE_COUNT` — Render replica count. Global in-flight is `floor(12 / instances)` from the PostgREST ~15 pool budget. Default `1` → global 12 / tenant 6.

Health check endpoint for Render:

- `GET /api/v1/health` liveness (expects `200` and `{ "ok": true }`, no database)
- `GET /api/v1/ready` readiness (expects `200`/`503` and `{ "ok": true|false }`, bounded PostgreSQL probe)
- PDF engine stays on owner system-health (no Chrome launch on health)
