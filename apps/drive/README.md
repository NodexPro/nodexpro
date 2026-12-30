# NodexPro Drive

Windows Cloud Files client. Documents stay in NodexPro. This PC never receives Storage credentials or a database connection.

## Install

1. In NodexPro, click **NodexPro Drive** next to the profile and download the installer.
2. Unzip `NodexProDriveSetup.zip`.
3. Double-click `NodexProDrive.exe` (or `install.cmd`).
4. Sign in once with your NodexPro email and password.
5. Explorer then shows **NodexPro Drive**. The same folder appears in standard Windows file pickers.

Do not install Python. Do not type an API address. Do not open a terminal.

Drive starts with Windows. You are not asked for the password again after reboot unless you sign out, switch user, or access is revoked.

Windows SmartScreen may warn because the installer is not yet code-signed. Choose **More info** → **Run anyway**. Do not turn SmartScreen off.

## Shared office PC

The tray icon shows the signed-in user.

- Sign in
- Switch user — ends the previous session, clears that user's managed catalog/cache, then signs in the next person
- Sign out

Do not reinstall to change user.

## Allowed / blocked

Allowed: open, attach, email, print, save a copy outside Drive.

Blocked by Windows Cloud Files (not only the Read-only attribute): delete, rename, move, edit, create, upload.

Revoking office access blocks Drive for that user, removes the managed catalog, and clears the managed cache. Copies already saved outside Drive, and files already given to another application, are not deleted.

Uninstall: `uninstall.ps1`. NodexPro itself keeps running.
