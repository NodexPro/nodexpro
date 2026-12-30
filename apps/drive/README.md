# NodexPro Drive — test build (Phase 02)

Windows Cloud Files client. Documents stay in NodexPro. This PC never receives Storage credentials or a database connection.

This branch is a personal test version. Production deploy, migrations, and certificates stay off until a separate owner approval.

## Owner test

1. Run the API and web from this branch (Drive routes are not on production yet).
2. In NodexPro, click **NodexPro Drive** next to the profile and download the installer zip.
3. Unzip and run `install.ps1`. Sign in once in the window. Explorer then shows **NodexPro Drive**.
4. Attach a file through a standard Windows file picker on a test page or test app. Confirm the full file.
5. Do not send files to authorities or real recipients.

If the API is not the production host, set `NODEXPRO_API_URL` (for example `http://127.0.0.1:3001/api/v1`) before install, or enter that URL in the sign-in window.

Uninstall: `uninstall.ps1`.

Allowed: open, attach, email, print, save a copy outside Drive.
Blocked: delete, rename, move, edit, create, upload (CFAPI deny + read-only placeholders; not attribute-only).

Revoking office access blocks Drive, removes the catalog, and clears the managed cache. Copies already saved outside Drive, and files already open, follow Windows limits.
