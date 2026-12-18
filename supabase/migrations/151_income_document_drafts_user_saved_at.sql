-- Durable truth: user-saved draft list visibility (טיוטות).
-- Scheduler-generated review workspaces keep user_saved_at NULL until explicit save_income_document_draft.

ALTER TABLE public.income_document_drafts
  ADD COLUMN IF NOT EXISTS user_saved_at timestamptz NULL;

COMMENT ON COLUMN public.income_document_drafts.user_saved_at IS
  'Set only by backend on explicit user save-draft. NULL = not listable as טיוטה (e.g. scheduler-generated review workspace).';

CREATE INDEX IF NOT EXISTS idx_income_document_drafts_org_status_user_saved
  ON public.income_document_drafts (organization_id, status)
  WHERE status = 'draft' AND user_saved_at IS NOT NULL;

-- Backfill (conservative):
-- 1) Cycle-generated drafts (income_recurring_document_cycles.generated_draft_id) → leave NULL.
-- 2) Payment-orchestration receipt drafts → leave NULL.
-- 3) Remaining status='draft' rows → treat as historical user drafts (user_saved_at = updated_at/created_at).
-- Templates linked only via source_draft_template_id are included in (3) if still status=draft;
-- they are not cycle-generated review workspaces.

UPDATE public.income_document_drafts AS d
SET user_saved_at = COALESCE(d.updated_at, d.created_at)
WHERE d.status = 'draft'
  AND d.user_saved_at IS NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.income_recurring_document_cycles AS c
    WHERE c.organization_id = d.organization_id
      AND c.generated_draft_id = d.id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.income_document_payment_operations AS op
    WHERE op.organization_id = d.organization_id
      AND op.receipt_draft_id = d.id
  );
