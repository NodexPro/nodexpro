/** In-memory flag for this tab only. Does not skip Core revoke or GoTrue getUser. */
let localDeviceSignOutStarted = false;

export function beginLocalDeviceSignOut(): void {
  localDeviceSignOutStarted = true;
}

export function isLocalDeviceSignOutStarted(): boolean {
  return localDeviceSignOutStarted;
}

export function clearLocalDeviceSignOut(): void {
  localDeviceSignOutStarted = false;
}
