-- 2026-12-02c
--
-- Run in the Supabase SQL editor of the Kongila project, after 2026-12-02 and
-- 2026-12-02b. Safe to run more than once.

-- ── 1. The issue date an operator puts on an invoice ───────────────────────
--
-- The builder asks for an issue date, but nothing stored it, so the PDF was
-- dated the day it was sent. The app works without this column (and says
-- so when an invoice is saved); with it, the chosen date is printed.

alter table public.invoices add column if not exists issue_date date;

-- ── 2. Clients can read the shortlist on their own requests ────────────────
--
-- matches_client_read compared matches.request_id with payload->>'id', the
-- id the old browser code invented. Matches are written against
-- talent_requests.id, so a client's own shortlist was invisible through row
-- level security (the app's server reads were unaffected). Either id now
-- counts.

drop policy if exists "matches_client_read" on public.matches;

create policy "matches_client_read" on public.matches
  for select to authenticated
  using (exists (
    select 1 from public.talent_requests tr
    where tr.client_id = (auth.uid())::text
      and ((tr.id)::text = (matches.request_id)::text
        or (tr.payload ->> 'id') = (matches.request_id)::text)
  ));
