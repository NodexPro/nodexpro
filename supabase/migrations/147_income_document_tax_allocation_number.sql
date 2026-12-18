-- Income document tax allocation number (מספר הקצאה) — draft + issued snapshot column.

ALTER TABLE income_document_drafts
  ADD COLUMN IF NOT EXISTS tax_allocation_number text;

ALTER TABLE income_documents
  ADD COLUMN IF NOT EXISTS tax_allocation_number text;

COMMENT ON COLUMN income_document_drafts.tax_allocation_number IS
  'Israeli Tax Authority allocation number (מספר הקצאה) entered before issue.';

COMMENT ON COLUMN income_documents.tax_allocation_number IS
  'Immutable copy of tax allocation number at issue time.';
