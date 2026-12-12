/**
 * הערות reminders are disabled (BUG-008 / BUG-009 cancelled).
 * Work Engine remains the owner of all other program reminders.
 * AppShell still mounts this component; it must not fetch /reminders/due.
 */

export function ReminderToasts({ enabled }: { enabled: boolean }) {
  void enabled;
  return null;
}
