-- ============================================================================
-- Skill assessments: the columns the rebuilt module needs
--
-- Run on staging first, after 2026-12-23-assessment-table-access.sql. It is
-- additive: no column is dropped, no row is deleted, and a re-run is
-- harmless. Two CHECK constraints are rebuilt to admit statuses the product
-- now uses; both settle existing rows first rather than failing.
--
-- What it adds, and why.
--
-- assessments had no updated_at, so the library could not sort by "last
-- touched" and an operator could not tell a paper edited this morning from
-- one untouched since October. It had no record of when it was published or
-- archived either, so the detail screen's history had nothing to show.
--
-- `paused` is a new status. Until now the only way to stop assigning an
-- assessment was to archive it, which also hid it from the library and read
-- as "retired" to anyone looking at the results that cite it. Pausing is the
-- reversible version of that.
--
-- assessment_questions had no way to retire a question. The bank only grows,
-- so a question written for a role Kongila no longer hires sat in the picker
-- forever next to the current ones. `archived` takes it out of the picker
-- without removing it from the papers that already contain it.
--
-- skill_assessment_results could not say what the candidate was actually
-- asked. The bank is shared and editable, so a question reworded after a
-- sitting silently rewrote the paper behind the score: the result showed the
-- new question beside the old answer, and a mark could not be defended or
-- appealed. "questionSnapshot" freezes the paper at submission.
--
-- NOTE on quoting: skill_assessment_results and talent_skill_assessments use
-- camelCase column names and have to be double-quoted. The four tables around
-- them are snake_case. This is pre-existing; see the note above the tables in
-- talent_assessments_migration.sql.
-- ============================================================================

-- One transaction. Each statement in a .sql file is otherwise committed on
-- its own, so the pre-check below would abort, the ALTERs after it would run
-- anyway, and the database would be left half-migrated — which is the one
-- outcome worse than not running it at all. Verified: with a stray status
-- present, nothing is applied.
begin;

-- ── Before: refuse to run against statuses we do not recognise ──────────────
--
-- The two constraints below are rebuilt. A row holding a status outside the
-- new vocabulary would fail the constraint and take the whole migration with
-- it, so it is found and named here while nothing has changed yet.
do $$
declare
  stray text;
begin
  select string_agg(distinct status, ', ') into stray
    from public.assessments
   where status is not null
     and status not in ('draft', 'published', 'paused', 'archived');
  if stray is not null then
    raise exception 'Not applied. assessments holds unrecognised status values: %. Settle these first.', stray;
  end if;

  select string_agg(distinct status, ', ') into stray
    from public.talent_skill_assessments
   where status is not null
     and status not in ('assigned', 'in_progress', 'submitted', 'marked', 'expired', 'cancelled');
  if stray is not null then
    raise exception 'Not applied. talent_skill_assessments holds unrecognised status values: %. Settle these first.', stray;
  end if;
end $$;

-- ── The assessment ──────────────────────────────────────────────────────────
alter table public.assessments
  -- When it last changed, for the library's "last updated" column and sort.
  add column if not exists updated_at    timestamptz,
  -- The two lifecycle moments worth keeping. Status says where it is now;
  -- these say when it got there.
  add column if not exists published_at  timestamptz,
  add column if not exists archived_at   timestamptz,
  -- Shown to the candidate before they start. Previously there was nowhere to
  -- put them, so every assessment opened with no instructions at all.
  add column if not exists instructions  text,
  add column if not exists difficulty    varchar(20),
  -- Version 1 unless this came from an edit to an assessment that had already
  -- been sat, in which case derived_from names the one it forked from.
  add column if not exists version       integer default 1,
  add column if not exists derived_from  varchar(255),
  add column if not exists updated_by    varchar(255);

-- Backfill: a row that has never been updated was last changed when it was
-- created. Leaving it null would sort every existing assessment to the bottom
-- of "recently updated", which is the opposite of true for the ones in use.
update public.assessments set updated_at = created_at where updated_at is null;
update public.assessments set version = 1 where version is null;

-- Rows that are already published have been published at some point, and the
-- only timestamp we hold is creation. Better an honest approximation than a
-- blank: the detail screen labels it "on or before".
update public.assessments set published_at = created_at
 where published_at is null and status = 'published';

do $$
begin
  alter table public.assessments drop constraint if exists assessments_status_check;
  alter table public.assessments
    add constraint assessments_status_check
    check (status in ('draft', 'published', 'paused', 'archived'));
end $$;

-- ── Categories and questions ────────────────────────────────────────────────
alter table public.assessment_categories
  add column if not exists archived    boolean default false,
  add column if not exists updated_at  timestamptz;

update public.assessment_categories set archived = false where archived is null;
update public.assessment_categories set updated_at = created_at where updated_at is null;

alter table public.assessment_questions
  -- Out of the picker, still on the papers that cite it.
  add column if not exists archived     boolean default false,
  add column if not exists difficulty   varchar(20),
  -- Shown after marking, and to a reviewer while marking. There was nowhere
  -- to record why an answer is the answer.
  add column if not exists explanation  text,
  add column if not exists created_at   timestamptz default now(),
  add column if not exists updated_at   timestamptz;

update public.assessment_questions set archived = false where archived is null;

-- ── The submission ──────────────────────────────────────────────────────────
alter table public.talent_skill_assessments
  -- An assignment withdrawn before it was sat. Distinct from expired, which
  -- is a deadline passing, and from deleting the row, which would take the
  -- fact that it was ever assigned with it.
  add column if not exists "cancelledAt"  timestamptz,
  add column if not exists "cancelledBy"  varchar(255),
  add column if not exists "assignedBy"   varchar(255);

do $$
begin
  alter table public.talent_skill_assessments
    drop constraint if exists talent_skill_assessments_status_check;
  alter table public.talent_skill_assessments
    add constraint talent_skill_assessments_status_check
    check (status in ('assigned', 'in_progress', 'submitted', 'marked', 'expired', 'cancelled'));
end $$;

-- ── The result ──────────────────────────────────────────────────────────────
alter table public.skill_assessment_results
  -- The paper as it was sat: wording, options, marks available, and the key
  -- for the machine-marked questions. Without this a result cannot be read
  -- back accurately once the shared bank moves on.
  add column if not exists "questionSnapshot"  jsonb;

-- ── Indexes ─────────────────────────────────────────────────────────────────
create index if not exists assessments_status_idx on public.assessments (status);
create index if not exists assessment_questions_category_idx on public.assessment_questions (category_id);
create index if not exists assessment_questions_archived_idx
  on public.assessment_questions (archived) where archived = false;
create index if not exists skill_assessment_results_assessment_idx
  on public.skill_assessment_results ("assessmentId");

-- ── Check it landed ─────────────────────────────────────────────────────────
do $$
declare
  found int;
begin
  select count(*) into found
    from information_schema.columns
   where table_schema = 'public'
     and (
       (table_name = 'assessments' and column_name in
         ('updated_at','published_at','archived_at','instructions','difficulty','version','derived_from','updated_by'))
       or (table_name = 'assessment_questions' and column_name in
         ('archived','difficulty','explanation','created_at','updated_at'))
       or (table_name = 'assessment_categories' and column_name in ('archived','updated_at'))
       or (table_name = 'talent_skill_assessments' and column_name in
         ('cancelledAt','cancelledBy','assignedBy'))
       or (table_name = 'skill_assessment_results' and column_name = 'questionSnapshot')
     );

  if found <> 19 then
    raise exception 'Not applied: expected 19 columns, found %.', found;
  end if;

  -- The statuses the product writes have to be storable, or the screens that
  -- write them fail at the database the first time they are used.
  begin
    insert into public.assessments (id, title, status) values ('__check__', 'constraint check', 'paused');
    delete from public.assessments where id = '__check__';
  exception when others then
    raise exception 'Not applied: assessments will not accept status ''paused'' (%).', sqlerrm;
  end;

  raise notice 'Assessment module schema applied: 19 columns, paused and cancelled accepted.';
end $$;

commit;
