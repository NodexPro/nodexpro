import { unsupportedProviderRestore } from '../core/profiles.mjs';

export function refuseUnsupportedRestore(profileId) {
  const result = unsupportedProviderRestore(profileId);
  if (result.ok) return result;
  throw new Error(result.reason);
}
