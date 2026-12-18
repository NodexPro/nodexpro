# 00B — Isolated diagnostics R2 (no purchase)

Diagnostic history is JSON objects in a **separate** Cloudflare R2 bucket. It must not use PostgreSQL, Render disk, `%TEMP%`, or the backup bucket `nodexpro-backups`. Cloudflare R2’s free allowance is enough; do not buy extra storage or a paid observability product.

Existing backup keys (`R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY`) are **rejected** by the API.

## 1. Create the bucket (Cloudflare dashboard)

1. Open [Cloudflare Dashboard](https://dash.cloudflare.com) → **R2 Object Storage**.
2. If R2 is not enabled on the account, enable it. Stay on the free usage tier. Do not add a paid plan.
3. **Create bucket**.
   - Name: `nodexpro-diagnostics` (must not contain `backup`).
   - Location: same as the existing backup bucket is fine.
4. Leave public access **off**. No custom domain is required.

## 2. Create an API token limited to that bucket

1. R2 → **Manage R2 API Tokens** → **Create API token**.
2. Name: `nodexpro-diagnostics-only`.
3. Permissions: **Object Read & Write** on bucket `nodexpro-diagnostics` only. Do not grant the backups bucket.
4. Copy **Access Key ID** and **Secret Access Key** once. These are `DIAGNOSTICS_R2_ACCESS_KEY_ID` / `DIAGNOSTICS_R2_SECRET_ACCESS_KEY`.
5. Copy the S3 API endpoint shown for the account.
   - Global: `https://<accountid>.r2.cloudflarestorage.com`
   - **EU jurisdiction bucket (NodexPro):** `https://<accountid>.eu.r2.cloudflarestorage.com`
   Do not paste a virtual-hosted URL (`https://nodexpro-diagnostics.<accountid>…`) and do not append the bucket name to the path. This is `DIAGNOSTICS_R2_ENDPOINT`.

## 3. Set Render env (API service)

Render → service `nodexpro` → Environment. Add:

```
DIAGNOSTICS_R2_ACCESS_KEY_ID=<token access key>
DIAGNOSTICS_R2_SECRET_ACCESS_KEY=<token secret>
DIAGNOSTICS_R2_ENDPOINT=https://<accountid>.eu.r2.cloudflarestorage.com
DIAGNOSTICS_R2_BUCKET=nodexpro-diagnostics
DIAGNOSTICS_R2_PREFIX=diagnostics
DIAGNOSTICS_WEB_URL=https://app.nodexpro.com
RESILIENCE_API_INSTANCE_COUNT=<Render replica count, usually 1>
```

Do **not** paste backup keys. Do **not** set `DIAGNOSTICS_R2_BUCKET=nodexpro-backups`.

Owner accident mail reuses the existing Resend account. On Render, confirm these **already-used** variables (do not create a second Resend key):

- `RESEND_API_KEY`
- `PLATFORM_OWNER_EMAIL`
- `RESILIENCE_ALERT_FROM` (not `EMAIL_FROM` / not invite from)

Save. A restart is needed only when you deploy the Phase I API (or if you want current production to start writing samples immediately — that code is not live until this package is deployed).

## 4. GitHub secrets for independent owner email

After merge, GitHub Actions workflow `resilience-availability.yml` probes Web + `/health` + `/ready` every 10 minutes **outside** Render and PostgreSQL, and emails the owner via Resend even if the API process is dead.

GitHub → Settings → Secrets and variables → Actions. Add the **same values as Render** (not new paid services):

- `RESEND_API_KEY`
- `PLATFORM_OWNER_EMAIL`
- `RESILIENCE_ALERT_FROM`

Mail is sent only on **accident** (ok→down) and **recovery** (down→ok). Stay-down does not re-mail. `/ready` failure while `/health` is 200 is emailed by the API (Postgres), not duplicated by GitHub.

## 5. Verify after API deploy

1. Wait one diagnostic interval (60 s).
2. In R2 bucket `nodexpro-diagnostics`, prefix `diagnostics/`, an object named `<iso-stamp>-<instance>.json` should appear.
3. The JSON has `web`, `api`, `postgres`, `auth` probes. History is not in PostgreSQL.
4. A planned outage test should produce one owner accident email and one recovery email. Do not use production financial writes for that test.

## If env is missing

The API stays up. Diagnostic history is `unavailable`. One error log: `diagnostic history unavailable; DIAGNOSTICS_R2_* required`. No JSONL, no local disk, no PostgreSQL table.
