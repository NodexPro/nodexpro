-- Forward-only correction of income_documents_immutable_after_issue().
-- Do not edit or re-run 159 — it is already applied (or attempted) in production.
--
-- 159 bug: the preliminary-edit exception required actor/accounting/cancel
-- columns to already match (NEW is not distinct from OLD) BEFORE allowing
-- business-field updates. If that gate missed, the raise list then rejected
-- the intended lines/totals/customer/date/PO UPDATE with:
--   income_documents business fields are immutable after issue
-- Live Save 409: P0001 / INCOME_DOCUMENT_IMMUTABLE_AFTER_ISSUE.
--
-- Intended contract:
--   issued quote / deal_invoice may be edited in place
--   SAME id, document_number, document_type, org/issuer/client
--   SAME accounting identity (reasserted from OLD)
--   business fields may change
--   tax invoices / receipts remain immutable
--   preliminary cancel exception unchanged from 159
--   Accounting Base posting UPDATEs remain allowed (158 raise list)

create or replace function public.income_documents_immutable_after_issue()
returns trigger
language plpgsql
as $$
begin
  if TG_OP = 'UPDATE' then
    -- Active preliminary edit (quote / deal_invoice only).
    -- Identity number/type/org/issuer/client must already match.
    -- Actor/accounting/cancel are reasserted from OLD so application
    -- write-back cannot skip this branch.
    if (
      OLD.document_status = 'issued'
      and NEW.document_status = 'issued'
      and OLD.document_type in ('quote', 'deal_invoice')
      and NEW.document_type is not distinct from OLD.document_type
      and NEW.document_number is not distinct from OLD.document_number
      and NEW.organization_id is not distinct from OLD.organization_id
      and NEW.represented_client_id is not distinct from OLD.represented_client_id
      and NEW.issuer_business_id is not distinct from OLD.issuer_business_id
    ) then
      NEW.actor_user_id := OLD.actor_user_id;
      NEW.acting_mode := OLD.acting_mode;
      NEW.source_draft_id := OLD.source_draft_id;
      NEW.accounting_posting_status := OLD.accounting_posting_status;
      NEW.accounting_entry_id := OLD.accounting_entry_id;
      NEW.accounting_entry_link_id := OLD.accounting_entry_link_id;
      NEW.accounting_posted_at := OLD.accounting_posted_at;
      NEW.accounting_posting_error := OLD.accounting_posting_error;
      NEW.accounting_posting_signature := OLD.accounting_posting_signature;
      NEW.cancelled_at := OLD.cancelled_at;
      NEW.cancelled_by_user_id := OLD.cancelled_by_user_id;
      NEW.cancel_reason := OLD.cancel_reason;
      return NEW;
    end if;

    -- Preliminary cancel exception (quote / deal_invoice only). Unchanged from 159.
    if (
      OLD.document_status = 'issued'
      and NEW.document_status = 'cancelled_future'
      and OLD.document_type in ('quote', 'deal_invoice')
      and OLD.organization_id is not distinct from NEW.organization_id
      and OLD.represented_client_id is not distinct from NEW.represented_client_id
      and OLD.issuer_business_id is not distinct from NEW.issuer_business_id
      and OLD.actor_user_id is not distinct from NEW.actor_user_id
      and OLD.acting_mode is not distinct from NEW.acting_mode
      and OLD.income_customer_id is not distinct from NEW.income_customer_id
      and OLD.customer_snapshot_json is not distinct from NEW.customer_snapshot_json
      and OLD.document_type is not distinct from NEW.document_type
      and OLD.document_number is not distinct from NEW.document_number
      and OLD.issue_date is not distinct from NEW.issue_date
      and OLD.currency is not distinct from NEW.currency
      and OLD.language is not distinct from NEW.language
      and OLD.lines_snapshot_json is not distinct from NEW.lines_snapshot_json
      and OLD.totals_snapshot_json is not distinct from NEW.totals_snapshot_json
      and OLD.legal_snapshot_json is not distinct from NEW.legal_snapshot_json
      and OLD.issuer_snapshot_json is not distinct from NEW.issuer_snapshot_json
      and OLD.source_draft_id is not distinct from NEW.source_draft_id
      and OLD.accounting_posting_status is not distinct from NEW.accounting_posting_status
      and OLD.accounting_entry_id is not distinct from NEW.accounting_entry_id
      and OLD.accounting_entry_link_id is not distinct from NEW.accounting_entry_link_id
      and OLD.accounting_posted_at is not distinct from NEW.accounting_posted_at
      and OLD.accounting_posting_error is not distinct from NEW.accounting_posting_error
      and OLD.accounting_posting_signature is not distinct from NEW.accounting_posting_signature
    ) then
      return NEW;
    end if;

    -- Default immutability (tax invoices, receipts, credit notes, identity attacks).
    -- Accounting posting columns are intentionally NOT in this list (158 contract):
    -- tax posting must still UPDATE accounting_* after issue.
    if (
      OLD.organization_id is distinct from NEW.organization_id
      or OLD.represented_client_id is distinct from NEW.represented_client_id
      or OLD.issuer_business_id is distinct from NEW.issuer_business_id
      or OLD.actor_user_id is distinct from NEW.actor_user_id
      or OLD.acting_mode is distinct from NEW.acting_mode
      or OLD.income_customer_id is distinct from NEW.income_customer_id
      or OLD.customer_snapshot_json is distinct from NEW.customer_snapshot_json
      or OLD.document_type is distinct from NEW.document_type
      or OLD.document_number is distinct from NEW.document_number
      or OLD.document_status is distinct from NEW.document_status
      or OLD.issue_date is distinct from NEW.issue_date
      or OLD.currency is distinct from NEW.currency
      or OLD.language is distinct from NEW.language
      or OLD.lines_snapshot_json is distinct from NEW.lines_snapshot_json
      or OLD.totals_snapshot_json is distinct from NEW.totals_snapshot_json
      or OLD.legal_snapshot_json is distinct from NEW.legal_snapshot_json
      or OLD.issuer_snapshot_json is distinct from NEW.issuer_snapshot_json
      or OLD.source_draft_id is distinct from NEW.source_draft_id
      or OLD.customer_po_reference is distinct from NEW.customer_po_reference
    ) then
      raise exception 'income_documents business fields are immutable after issue';
    end if;
    return NEW;
  end if;
  return NEW;
end;
$$;
