-- ═══════════════════════════════════════════════════════════════════════════
-- The accepted offer, carried into its contract.
--
-- Run after 2026-12-17-offer-workspace.sql. Idempotent.
--
-- What was wrong
-- ──────────────
-- startContractForOffer built the contract row like this:
--
--   rate_type:        weekly ? 'Weekly' : 'Monthly'
--   rate_amount:      offer.proposed_rate_usd
--   monthly_rate_usd: offer.proposed_rate_usd
--   currency:         'USD'
--
-- For an outsourcing engagement that is correct. For the other three it
-- destroys the agreement the moment it is accepted:
--
--   * A direct hire's annual salary is not carried at all. The contract gets
--     whatever was in proposed_rate_usd, labelled Monthly, and the placement
--     fee is then calculated from that.
--   * A project's fee becomes a monthly rate, so a 48,000 project reads as
--     48,000 a month.
--   * A managed workforce's seat count vanishes, so a six-seat team becomes
--     one line at the per-seat rate.
--   * The currency is overwritten with USD whatever the client agreed.
--
-- Everything the client described - the location, the arrangement, who the
-- person reports to, the scope - had nowhere to land either, so the contract
-- was written from an email rather than from the offer.
--
-- rate_type is deliberately left alone. Its CHECK allows only 'Hourly' and
-- 'Monthly' and things downstream compare against those two strings, so the
-- true basis goes in rate_basis instead of widening a constraint other code
-- relies on.
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── The money, per service line ────────────────────────────────────────────

ALTER TABLE contracts ADD COLUMN IF NOT EXISTS currency        text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS rate_basis      text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS annual_salary   numeric;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS project_fee_usd numeric;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS seats           integer;

-- ─── The engagement, as agreed ──────────────────────────────────────────────

ALTER TABLE contracts ADD COLUMN IF NOT EXISTS role_title              text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS department             text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS reporting_to           text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS work_arrangement       text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS work_location          text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS time_zone              text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS working_hours          text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS hours_per_week         integer;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS engagement_description text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS responsibilities       text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS scope_of_work          text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS deliverables           text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS coverage_requirements  text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS probation_months       integer;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS benefits               text;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS special_instructions   text;

ALTER TABLE contracts DROP CONSTRAINT IF EXISTS contracts_rate_basis_check;
ALTER TABLE contracts ADD CONSTRAINT contracts_rate_basis_check
  CHECK (rate_basis IS NULL OR rate_basis IN
    ('hourly', 'daily', 'weekly', 'fortnightly', 'monthly', 'quarterly',
     'annual', 'per_seat', 'project_fee', 'milestone', 'on_completion', 'fixed'));

ALTER TABLE contracts DROP CONSTRAINT IF EXISTS contracts_currency_check;
ALTER TABLE contracts ADD CONSTRAINT contracts_currency_check
  CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$');

ALTER TABLE contracts DROP CONSTRAINT IF EXISTS contracts_seats_check;
ALTER TABLE contracts ADD CONSTRAINT contracts_seats_check
  CHECK (seats IS NULL OR seats >= 1);

-- ─── Backfill ───────────────────────────────────────────────────────────────
--
-- Existing contracts get the currency they have always implicitly had, and a
-- basis read from the rate_type that was all there was.

UPDATE contracts SET currency = 'USD' WHERE currency IS NULL;

UPDATE contracts
   SET rate_basis = CASE lower(COALESCE(rate_type, 'monthly'))
                      WHEN 'hourly' THEN 'hourly'
                      WHEN 'weekly' THEN 'weekly'
                      ELSE 'monthly'
                    END
 WHERE rate_basis IS NULL;

-- Role titles, from the offer each contract came from, where one exists.
UPDATE contracts c
   SET role_title = o.role_title
  FROM offers o
 WHERE c.offer_id = o.id
   AND c.role_title IS NULL
   AND o.role_title IS NOT NULL;

-- ─── Prove it ───────────────────────────────────────────────────────────────

DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(needed, ', ')
    INTO missing
    FROM unnest(ARRAY[
      'currency', 'rate_basis', 'annual_salary', 'project_fee_usd', 'seats',
      'role_title', 'work_arrangement', 'scope_of_work', 'probation_months'
    ]) AS needed
   WHERE NOT EXISTS (
     SELECT 1 FROM information_schema.columns
      WHERE table_name = 'contracts' AND column_name = needed
   );

  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'contracts is still missing: %', missing;
  END IF;

  IF EXISTS (SELECT 1 FROM contracts WHERE currency IS NULL) THEN
    RAISE EXCEPTION 'some contracts still have no currency';
  END IF;

  RAISE NOTICE 'Contract-from-offer migration applied cleanly.';
END $$;
