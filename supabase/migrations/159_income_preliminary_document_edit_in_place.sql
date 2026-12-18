-- Allow active Quote / Deal Invoice edits in place.
-- These preliminary documents have no accounting/legal force, but their identity is fixed:
-- no new document number, no new income_documents row, no conversion lineage.

create or replace function public.income_documents_immutable_after_issue()
returns trigger
language plpgsql
as $$
begin
  if TG_OP = 'UPDATE' then
    -- Active preliminary edit exception (quote / deal_invoice only).
    -- Business fields may change, identity/accounting/lineage fields may not.
    if (
      OLD.document_status = 'issued'
      and NEW.document_status = 'issued'
      and OLD.document_type in ('quote', 'deal_invoice')
      and NEW.document_type = OLD.document_type
      and NEW.document_number is not distinct from OLD.document_number
      and NEW.organization_id is not distinct from OLD.organization_id
      and NEW.represented_client_id is not distinct from OLD.represented_client_id
      and NEW.issuer_business_id is not distinct from OLD.issuer_business_id
      and NEW.actor_user_id is not distinct from OLD.actor_user_id
      and NEW.acting_mode is not distinct from OLD.acting_mode
      and NEW.source_draft_id is not distinct from OLD.source_draft_id
      and NEW.accounting_posting_status is not distinct from OLD.accounting_posting_status
      and NEW.accounting_entry_id is not distinct from OLD.accounting_entry_id
      and NEW.accounting_entry_link_id is not distinct from OLD.accounting_entry_link_id
      and NEW.accounting_posted_at is not distinct from OLD.accounting_posted_at
      and NEW.accounting_posting_error is not distinct from OLD.accounting_posting_error
      and NEW.accounting_posting_signature is not distinct from OLD.accounting_posting_signature
      and NEW.cancelled_at is not distinct from OLD.cancelled_at
      and NEW.cancelled_by_user_id is not distinct from OLD.cancelled_by_user_id
      and NEW.cancel_reason is not distinct from OLD.cancel_reason
    ) then
      return NEW;
    end if;

    -- Preliminary cancel exception (quote / deal_invoice only).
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
      or OLD.accounting_posting_status is distinct from NEW.accounting_posting_status
      or OLD.accounting_entry_id is distinct from NEW.accounting_entry_id
      or OLD.accounting_entry_link_id is distinct from NEW.accounting_entry_link_id
      or OLD.accounting_posted_at is distinct from NEW.accounting_posted_at
      or OLD.accounting_posting_error is distinct from NEW.accounting_posting_error
      or OLD.accounting_posting_signature is distinct from NEW.accounting_posting_signature
    ) then
      raise exception 'income_documents business fields are immutable after issue';
    end if;
    return NEW;
  end if;
  return NEW;
end;
$$;
