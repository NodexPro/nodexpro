/** CAS renew must match the holder and an unexpired lease. */

export function shouldAbortSchedulerAfterLeaseRenew(
  renew: { renewed?: boolean } | null | undefined,
): boolean {
  return renew?.renewed !== true;
}
