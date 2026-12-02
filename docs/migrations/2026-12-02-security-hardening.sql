-- 2026-12-02 security hardening
--
-- Run in the Supabase SQL editor of the Kongila project (bsmwuofugczuhdbintgs).
-- Safe to run more than once.

-- ── 1. Candidates can read their own offers ────────────────────────────────
--
-- offers.talent_id holds the talent profile id. The policy compared it with
-- auth.uid(), the auth user id, so it never matched and a candidate could not
-- read their own offer through row level security. The app reads offers with
-- the service role, so this mostly mattered for realtime and any direct read;
-- it is fixed so the rule says what it was meant to say.

drop policy if exists "offers_talent_read" on public.offers;

create policy "offers_talent_read" on public.offers
  for select to authenticated
  using (
    (talent_id)::text = (auth.uid())::text
    or exists (
      select 1 from public.talent_profiles tp
      where (tp.id)::text = (offers.talent_id)::text
        and (tp.user_id)::text = (auth.uid())::text
    )
  );

-- ── 2. One invoice number, one invoice ─────────────────────────────────────
--
-- Numbers are worked out by reading the month's highest and adding one, so
-- two invoices sent at the same moment could take the same number. A unique
-- index makes the second one fail, and the send retries with the next number.
--
-- If duplicates already exist the index cannot be built. This block says so
-- instead of failing the whole script; the query in the notice lists them.

do $$
begin
  if exists (
    select 1 from public.invoices
    where invoice_number is not null
    group by invoice_number having count(*) > 1
  ) then
    raise notice 'invoices_invoice_number_key NOT created: duplicate invoice numbers exist. '
      'List them with: select invoice_number, count(*) from public.invoices '
      'where invoice_number is not null group by 1 having count(*) > 1;';
  else
    create unique index if not exists invoices_invoice_number_key
      on public.invoices (invoice_number)
      where invoice_number is not null;
  end if;
end $$;

-- ── 3. Upload size limit on contract files ─────────────────────────────────
--
-- The app asks for 25 MB at most, but a signed upload URL does not enforce
-- that by itself. The bucket limit does.

update storage.buckets
set file_size_limit = 26214400
where id = 'contract-files' and (file_size_limit is null or file_size_limit > 26214400);

-- ── 4. See every policy (for review, changes nothing) ──────────────────────
--
-- select tablename, policyname, cmd, roles, qual, with_check
-- from pg_policies where schemaname = 'public' order by 1, 2;
