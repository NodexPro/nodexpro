-- 03.2 — at most one in-flight delivery attempt per source+channel.
-- Existing unique (organization_id, idempotency_key) still covers same-key replay
-- (including timeout after the first row already reached sent).
--
-- This partial unique blocks concurrent *new* keys while result='pending'.
-- It does not apply once the first attempt is sent/failed, so a later INSERT
-- after a completed send is allowed (new command key / retry).
--
-- Do NOT rewrite pending → failed here. Isolated read-only check found 0
-- duplicate pending groups on nodexpro_resilience_00c_full. If CREATE UNIQUE
-- INDEX fails on another database, stop and reconcile separately — never
-- auto-close pending without a proven provider result.

create unique index if not exists uq_delivery_attempts_pending_source_channel
  on public.delivery_attempts (
    organization_id,
    source_module,
    source_entity_type,
    source_entity_id,
    channel
  )
  where result = 'pending';
