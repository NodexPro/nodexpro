/**
 * Module-level optimistic checkbox overlay.
 * Isolated by user/org in the mark key. Cleared on logout, session drop, and office switch.
 */
import type { OptimisticCheckboxEntry } from './client-operations-checkbox-optimistic.pure';

const annualReceivedPendingStore = {
  entries: new Map<string, OptimisticCheckboxEntry>(),
};

export function annualReceivedPendingEntries(): Map<string, OptimisticCheckboxEntry> {
  return annualReceivedPendingStore.entries;
}

export function clearClientOperationsOptimisticStores(): void {
  annualReceivedPendingStore.entries.clear();
}
