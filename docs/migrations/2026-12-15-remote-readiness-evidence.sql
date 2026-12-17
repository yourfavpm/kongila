-- ───────────────────────────────────────────────────────────────────────────
-- Remote Readiness evidence (stage 4)
--
-- The stage has produced the `remoteReadiness` score since the grading model
-- was written, and nothing ever collected the evidence behind it. The admin
-- card read internet, hardware, power and workspace values if they were
-- present; no screen in either portal ever wrote them.
--
-- One jsonb column holds the whole exchange: what was asked for, the four
-- files the candidate uploaded, the per-item verdicts, the score, and the
-- history of each round. It sits on talent_profiles rather than in its own
-- table because it is one record per candidate, always read with the profile,
-- and never queried across candidates — the same reasoning that put
-- vetting_pipeline there.
--
-- Safe to run twice.
-- ───────────────────────────────────────────────────────────────────────────

alter table public.talent_profiles
  add column if not exists remote_readiness jsonb;

comment on column public.talent_profiles.remote_readiness is
  'Stage 4 evidence: request, uploads, per-item verdicts, score and history. Shape defined in packages/matching-engine/remoteReadiness.ts.';

-- Candidates waiting on a review, and candidates who have been asked and have
-- not finished. Both are worklists an operator opens daily, and both are a
-- small slice of the table.
create index if not exists talent_profiles_remote_readiness_status_idx
  on public.talent_profiles ((remote_readiness ->> 'status'))
  where remote_readiness is not null;

-- ───────────────────────────────────────────────────────────────────────────
-- Grants
--
-- Read for the browser, writes server-side only, matching
-- 2026-12-02b-lock-browser-writes.sql. The candidate's own uploads go through
-- /api/vetting/remote-readiness, which checks the session before writing, and
-- the review goes through the admin route behind the talent.vet permission.
-- A column a candidate could write directly would let them mark their own
-- evidence approved.
-- ───────────────────────────────────────────────────────────────────────────

grant select (remote_readiness) on public.talent_profiles to anon, authenticated;

-- After: no insert, update or delete for the browser roles on this table.
select grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name = 'talent_profiles'
  and grantee in ('anon', 'authenticated')
  and privilege_type in ('INSERT', 'UPDATE', 'DELETE');
