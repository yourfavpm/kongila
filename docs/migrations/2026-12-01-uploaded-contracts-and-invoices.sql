-- Contracts by upload, and invoices built by hand.
--
-- Run this after the four 2026-11-20 migrations. Everything is IF NOT EXISTS,
-- so running it twice is harmless.
--
-- What changes, and why.
--
-- Contracts are no longer generated from a template. An operator uploads the
-- document each party is to sign, sends it, and the party returns a signed
-- copy as a file. That is how the business actually works today: the wording
-- is settled in a Word document between people, and asking the product to
-- assemble it from merge fields was solving a problem nobody had yet.
--
-- So contract_documents keeps its per-party lifecycle and gains two files:
-- the one issued and the one returned. The generated `body` column stays, and
-- stays readable, so contracts already produced that way still open.
--
-- Invoices stop being derived from the contract. An operator writes one
-- against an executed contract, picking the service type, the lines and the
-- amounts. The invoices table already held almost everything that needs; what
-- it lacked was a recurrence, so a monthly invoice can issue itself.

-- ─── The two documents, as files ─────────────────────────────────────────────

ALTER TABLE contract_documents ADD COLUMN IF NOT EXISTS issued_file_url    text;
ALTER TABLE contract_documents ADD COLUMN IF NOT EXISTS issued_file_name   text;
ALTER TABLE contract_documents ADD COLUMN IF NOT EXISTS issued_file_size   bigint;
ALTER TABLE contract_documents ADD COLUMN IF NOT EXISTS issued_at          timestamptz;
ALTER TABLE contract_documents ADD COLUMN IF NOT EXISTS issued_by          text;

ALTER TABLE contract_documents ADD COLUMN IF NOT EXISTS signed_file_url    text;
ALTER TABLE contract_documents ADD COLUMN IF NOT EXISTS signed_file_name   text;
ALTER TABLE contract_documents ADD COLUMN IF NOT EXISTS signed_file_size   bigint;
ALTER TABLE contract_documents ADD COLUMN IF NOT EXISTS returned_at        timestamptz;
ALTER TABLE contract_documents ADD COLUMN IF NOT EXISTS returned_by        text;

ALTER TABLE contract_documents ADD COLUMN IF NOT EXISTS approved_at        timestamptz;
ALTER TABLE contract_documents ADD COLUMN IF NOT EXISTS approved_by        text;
ALTER TABLE contract_documents ADD COLUMN IF NOT EXISTS rejection_reason   text;
ALTER TABLE contract_documents ADD COLUMN IF NOT EXISTS reminded_at        timestamptz;
ALTER TABLE contract_documents ADD COLUMN IF NOT EXISTS reminder_count     integer NOT NULL DEFAULT 0;

-- The lifecycle gains two states. 'returned' is the party's signed copy
-- waiting to be checked; 'approved' is an operator having checked it. The
-- older generated-document states stay valid so nothing in flight breaks.
ALTER TABLE contract_documents
  DROP CONSTRAINT IF EXISTS contract_documents_status_check;
ALTER TABLE contract_documents
  ADD CONSTRAINT contract_documents_status_check
  CHECK (status IN ('draft', 'sent', 'viewed', 'returned', 'approved', 'rejected', 'signed', 'void'));

-- How this contract's documents came about, so a contract generated last week
-- and one uploaded today can be told apart without guessing from the columns.
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS document_source text NOT NULL DEFAULT 'upload';
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS executed_at     timestamptz;

-- ─── Invoices written by hand ────────────────────────────────────────────────

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS created_by          text;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS notes               text;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS po_number           text;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS tax_rate_pct        numeric;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS tax_label           text;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS origin              text NOT NULL DEFAULT 'system';

-- Recurrence. is_recurring already existed as a flag with nothing behind it:
-- nothing read it and nothing ever issued the next one. These say how often,
-- when the next one goes out, and when to stop.
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS recurrence           text;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS recurrence_day       integer;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS recurrence_next_at   date;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS recurrence_until     date;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS recurrence_parent_id text;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS reminded_at          timestamptz;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS reminder_count       integer NOT NULL DEFAULT 0;

ALTER TABLE invoices
  DROP CONSTRAINT IF EXISTS invoices_recurrence_check;
ALTER TABLE invoices
  ADD CONSTRAINT invoices_recurrence_check
  CHECK (recurrence IS NULL
         OR recurrence IN ('weekly', 'fortnightly', 'monthly', 'quarterly', 'yearly'));

-- The pass that issues the next one reads this.
CREATE INDEX IF NOT EXISTS invoices_recurrence_due_idx
  ON invoices (recurrence_next_at)
  WHERE recurrence IS NOT NULL;

CREATE INDEX IF NOT EXISTS invoices_client_status_idx
  ON invoices (client_id, status);

-- ─── Storage ─────────────────────────────────────────────────────────────────
-- A private bucket for the contract files. Private: a contract reaches a party
-- through a signed URL issued to that party, never through a public link that
-- works for anyone who has it.

INSERT INTO storage.buckets (id, name, public)
SELECT 'contract-files', 'contract-files', false
WHERE NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'contract-files');

-- Written and read by the server with the service role key, so no policy for
-- the browser. The browser uploads through a signed upload URL the server
-- issues after checking who is asking.
