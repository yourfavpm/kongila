-- ═══════════════════════════════════════════════════════════════════════════
-- The offer, as the business actually agrees one.
--
-- Run this once, in the Supabase SQL editor, on staging first. Everything is
-- IF NOT EXISTS or guarded by a DO block, so running it twice is harmless.
--
-- What was wrong
-- ──────────────
-- The offers table was built around a single monthly figure in US dollars.
-- Every service line was pushed through proposed_rate_usd and a payment
-- period that could only be 'monthly' or 'weekly'. That works for one of the
-- four service lines and quietly destroys the terms of the other three:
--
--   * A direct hire is agreed as an annual salary. Stored as a monthly rate
--     it is a number nobody in the business recognises, and the placement fee
--     is calculated from it.
--   * A project is bought for a fixed fee against milestones. 'monthly' is
--     not a thing a project offer can be.
--   * A managed workforce is bought by the seat. The seat count lived in free
--     text on the hiring request, so the commercial basis of the engagement
--     was a sentence somebody had typed.
--   * Nothing recorded a currency. Every amount in the system is asserted to
--     be USD by its column name and by nothing else.
--
-- Everything the client described in the offer form - the location, the work
-- arrangement, who the person reports to, what the scope is - had nowhere to
-- go either, so operations re-asked for it by email and the contract was
-- written from the email rather than from the offer.
--
-- What this adds
-- ──────────────
-- 1. The commercial fields each service line actually needs, as numbers and
--    dates rather than prose.
-- 2. A currency, so an amount means something.
-- 3. The decision record: who approved, when, who sent it, what the terms
--    were at the moment of approval.
-- 4. offer_attachments, so a client's supporting documents stay with the
--    offer.
-- 5. offer_events, an offer-scoped audit trail. audit_logs is a flat table
--    with no offer id, so "what happened to this offer" was unanswerable.
-- 6. 'withdrawn' on the status enum, which the lifecycle has always needed
--    and never had.
--
-- Nothing is dropped and nothing is rewritten. Existing offers keep their
-- values; the new columns are null until somebody fills them.
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── 1. Status enum ─────────────────────────────────────────────────────────
-- An offer that is pulled before anybody answers is not declined and not
-- expired. Without this value it was being left at sent_to_talent for ever.

-- Not wrapped in a DO block: Postgres refuses ALTER TYPE ... ADD VALUE from
-- inside a function body. IF NOT EXISTS makes the statement itself idempotent.
-- Nothing below uses the new value, which is the other rule about adding an
-- enum value inside a transaction.
ALTER TYPE offer_status_enum ADD VALUE IF NOT EXISTS 'withdrawn';

-- ─── 2. Identity and money ──────────────────────────────────────────────────

-- Something a person can say down the phone. 'KNG-OFR-2026-0001' is an offer
-- reference; '7b3f9c2e-...' is not, which is why every conversation about an
-- offer has so far been conducted by candidate name and guesswork.
ALTER TABLE offers ADD COLUMN IF NOT EXISTS offer_reference text;

-- The currency the amounts on this row are in. Defaulted to USD because that
-- is what every existing row is, by the column names, and backfilled below so
-- no row is left asserting nothing.
ALTER TABLE offers ADD COLUMN IF NOT EXISTS currency text;

-- Direct hire. The salary as agreed, per year, not divided by twelve. The
-- placement fee is a function of this number, so deriving it back out of a
-- monthly figure is how a fee ends up wrong by rounding.
ALTER TABLE offers ADD COLUMN IF NOT EXISTS annual_salary numeric;

-- Managed workforce. How many seats, as a number.
ALTER TABLE offers ADD COLUMN IF NOT EXISTS seats integer;

-- Project execution. project_fee_usd arrived with the 2026-11-20 migration;
-- repeated here so this file can be run on a database that skipped it.
ALTER TABLE offers ADD COLUMN IF NOT EXISTS project_fee_usd numeric;

-- ─── 3. The engagement, as described ────────────────────────────────────────

ALTER TABLE offers ADD COLUMN IF NOT EXISTS department              text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS reporting_to            text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS work_arrangement        text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS work_location           text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS time_zone               text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS working_hours           text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS engagement_description  text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS responsibilities        text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS scope_of_work           text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS deliverables            text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS required_skills         text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS coverage_requirements   text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS supervision_expectations text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS probation_months        integer;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS benefits                text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS proposed_end_date       date;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS special_instructions    text;

-- ─── 4. The decision record ─────────────────────────────────────────────────
--
-- Approval and dispatch are two decisions and were one column. Recording who
-- approved and when is the difference between an audit trail and a status
-- string that somebody changed at some point.

ALTER TABLE offers ADD COLUMN IF NOT EXISTS submitted_at          timestamptz;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS assigned_reviewer_id  text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS approved_by           text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS approved_at           timestamptz;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS sent_by               text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS declined_at           timestamptz;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS withdrawn_at          timestamptz;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS withdrawn_by          text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS withdrawn_reason      text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS revision_requested_at timestamptz;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS revision_count        integer DEFAULT 0;

-- What the client is told. admin_note_internal already exists and is
-- internal, which is exactly why a reviewer cannot use it to ask the client a
-- question. These two must not be the same column.
ALTER TABLE offers ADD COLUMN IF NOT EXISTS admin_review_note     text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS client_revision_note  text;

-- A hash of the commercial terms at the moment of approval. If the terms
-- change afterwards, dispatch is refused and the offer goes back for review,
-- rather than a candidate receiving terms nobody approved.
ALTER TABLE offers ADD COLUMN IF NOT EXISTS approved_terms_fingerprint text;

-- ─── 5. Loosen the commercial constraints ───────────────────────────────────
--
-- The CHECK constraints encoded the assumption this migration exists to
-- remove. A project offer could not record how it is paid, because the only
-- legal values were 'monthly' and 'weekly'.

ALTER TABLE offers DROP CONSTRAINT IF EXISTS offers_payment_period_check;
ALTER TABLE offers ADD CONSTRAINT offers_payment_period_check
  CHECK (payment_period IS NULL OR payment_period IN
    ('hourly', 'daily', 'weekly', 'fortnightly', 'monthly', 'quarterly',
     'annual', 'milestone', 'on_completion', 'fixed'));

ALTER TABLE offers DROP CONSTRAINT IF EXISTS offers_payment_model_check;
ALTER TABLE offers ADD CONSTRAINT offers_payment_model_check
  CHECK (payment_model IS NULL OR payment_model IN
    ('flat_rate', 'hourly', 'annual_salary', 'per_seat', 'project_fee', 'milestone'));

ALTER TABLE offers DROP CONSTRAINT IF EXISTS offers_work_arrangement_check;
ALTER TABLE offers ADD CONSTRAINT offers_work_arrangement_check
  CHECK (work_arrangement IS NULL OR work_arrangement IN ('remote', 'hybrid', 'onsite'));

ALTER TABLE offers DROP CONSTRAINT IF EXISTS offers_seats_check;
ALTER TABLE offers ADD CONSTRAINT offers_seats_check
  CHECK (seats IS NULL OR seats >= 1);

-- A currency is three letters or it is nothing. Stops 'naira', 'N', '₦' and
-- 'usd ' from all being different currencies.
ALTER TABLE offers DROP CONSTRAINT IF EXISTS offers_currency_check;
ALTER TABLE offers ADD CONSTRAINT offers_currency_check
  CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$');

-- ─── 6. Attachments ─────────────────────────────────────────────────────────
--
-- A client's supporting documents, held against the offer. Separate rows
-- rather than a JSON array so one can be removed without rewriting the rest,
-- and so a storage path is a column that can be checked.

CREATE TABLE IF NOT EXISTS offer_attachments (
  id            text PRIMARY KEY DEFAULT (gen_random_uuid())::text,
  offer_id      text NOT NULL,
  file_url      text NOT NULL,
  file_name     text NOT NULL,
  file_size     bigint,
  content_type  text,
  uploaded_by   text,
  uploaded_at   timestamptz NOT NULL DEFAULT now(),
  removed_at    timestamptz
);

CREATE INDEX IF NOT EXISTS offer_attachments_offer_idx
  ON offer_attachments (offer_id) WHERE removed_at IS NULL;

-- ─── 7. The offer's own history ─────────────────────────────────────────────
--
-- audit_logs has no offer id and no before/after, so "show me what happened
-- to this offer" could only be answered by reading free text. This table is
-- append-only in practice and scoped to one offer.
--
-- visibility decides who may read a row. An internal reviewer note is not the
-- client's business, and a client's revision is not a private matter; putting
-- that decision in the row means the read query does not have to guess.

CREATE TABLE IF NOT EXISTS offer_events (
  id           text PRIMARY KEY DEFAULT (gen_random_uuid())::text,
  offer_id     text NOT NULL,
  event        text NOT NULL,
  actor_id     text,
  actor_label  text,
  actor_kind   text,
  from_status  text,
  to_status    text,
  note         text,
  changes      jsonb,
  visibility   text NOT NULL DEFAULT 'internal',
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT offer_events_visibility_check
    CHECK (visibility IN ('internal', 'client', 'talent', 'all'))
);

CREATE INDEX IF NOT EXISTS offer_events_offer_idx
  ON offer_events (offer_id, created_at DESC);

-- ─── 8. Indexes the queue needs ─────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS offers_status_idx        ON offers (status);
CREATE INDEX IF NOT EXISTS offers_client_idx        ON offers (client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS offers_talent_idx        ON offers (talent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS offers_reviewer_idx      ON offers (assigned_reviewer_id)
  WHERE assigned_reviewer_id IS NOT NULL;

-- One reference per offer, once they have been backfilled.
CREATE UNIQUE INDEX IF NOT EXISTS offers_reference_idx
  ON offers (offer_reference) WHERE offer_reference IS NOT NULL;

-- ─── 9. Row level security ──────────────────────────────────────────────────
--
-- Both tables are written by the server with the service role key and read by
-- nothing else, so the browser gets no policy at all. RLS on with no policy
-- means the anon and authenticated roles can read nothing, which is the
-- intent; the explicit REVOKE says so to anyone reading the schema.

ALTER TABLE offer_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE offer_events      ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON offer_attachments FROM anon, authenticated;
REVOKE ALL ON offer_events      FROM anon, authenticated;

-- ─── 10. Backfill ───────────────────────────────────────────────────────────
--
-- Existing rows get the values they have always implicitly had, so no code
-- has to carry a "null means USD" rule for ever.

UPDATE offers SET currency = 'USD' WHERE currency IS NULL;

-- submitted_at for anything already past draft. created_at is the closest
-- honest answer: the client submitted at creation, because there were no
-- drafts until now.
UPDATE offers
   SET submitted_at = created_at
 WHERE submitted_at IS NULL
   AND status::text <> 'draft';

-- References, oldest first, so the numbering reads as a sequence rather than
-- as whatever order the table happened to return.
WITH numbered AS (
  SELECT id,
         'KNG-OFR-' || to_char(COALESCE(created_at, now()), 'YYYY') || '-' ||
         lpad(ROW_NUMBER() OVER (
           PARTITION BY to_char(COALESCE(created_at, now()), 'YYYY')
           ORDER BY created_at NULLS LAST, id
         )::text, 4, '0') AS reference
    FROM offers
   WHERE offer_reference IS NULL
)
UPDATE offers o
   SET offer_reference = n.reference
  FROM numbered n
 WHERE o.id = n.id;

-- Annual salary for existing direct-hire offers, from the monthly figure that
-- was all there was. Marked in the event log so nobody later reads it as a
-- number the client typed.
WITH derived AS (
  SELECT id, ROUND(proposed_rate_usd * 12, 2) AS yearly
    FROM offers
   WHERE annual_salary IS NULL
     AND proposed_rate_usd IS NOT NULL
     AND lower(replace(COALESCE(service_type, ''), ' ', '_'))
           IN ('hire_talent', 'direct_hire', 'placement')
     AND COALESCE(payment_period, 'monthly') = 'monthly'
)
UPDATE offers o
   SET annual_salary = d.yearly
  FROM derived d
 WHERE o.id = d.id;

INSERT INTO offer_events (offer_id, event, actor_label, actor_kind, note, visibility)
SELECT id,
       'migration.backfill',
       'Migration 2026-12-17',
       'system',
       'annual_salary was derived as twelve times the stored monthly rate. '
         || 'It is an estimate, not a figure the client entered.',
       'internal'
  FROM offers
 WHERE annual_salary IS NOT NULL
   AND lower(replace(COALESCE(service_type, ''), ' ', '_'))
         IN ('hire_talent', 'direct_hire', 'placement')
   AND NOT EXISTS (
     SELECT 1 FROM offer_events e
      WHERE e.offer_id = offers.id AND e.event = 'migration.backfill'
   );

-- ─── 11. Prove it ───────────────────────────────────────────────────────────
--
-- Raises if anything above did not take, and rolls back its own test row.

DO $$
DECLARE
  missing text;
  unreferenced integer;
BEGIN
  SELECT string_agg(needed, ', ')
    INTO missing
    FROM unnest(ARRAY[
      'offer_reference', 'currency', 'annual_salary', 'seats', 'project_fee_usd',
      'work_arrangement', 'submitted_at', 'approved_by', 'approved_at', 'sent_by',
      'withdrawn_at', 'admin_review_note', 'approved_terms_fingerprint'
    ]) AS needed
   WHERE NOT EXISTS (
     SELECT 1 FROM information_schema.columns
      WHERE table_name = 'offers' AND column_name = needed
   );

  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'offers is still missing: %', missing;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'offer_attachments') THEN
    RAISE EXCEPTION 'offer_attachments was not created';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'offer_events') THEN
    RAISE EXCEPTION 'offer_events was not created';
  END IF;

  SELECT count(*) INTO unreferenced FROM offers WHERE offer_reference IS NULL;
  IF unreferenced > 0 THEN
    RAISE EXCEPTION '% offer(s) have no reference', unreferenced;
  END IF;

  RAISE NOTICE 'Offer workspace migration applied cleanly.';
END $$;
