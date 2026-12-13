-- 2026-12-03: preview of the staging reset. READ ONLY: changes nothing.
-- Lists every table, its row count and what the reset would do, plus a check
-- that admin@kongila.io exists as super_admin. Run in the Supabase SQL editor.

select table_name,
       (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', table_name), false, true, '')))[1]::text::bigint as row_count,
       case
         when table_name = any (array['roles','role_permissions','permissions','platform_settings','settings',
           'skills','assessment_categories','assessments','assessment_questions',
           'fee_config','fee_rules','contract_templates','auth_email_otp_ip_limits']) then 'KEPT (platform set-up)'
         when table_name = 'users' then 'deleted except the admin'
         when table_name = 'user_roles' then 'deleted except the admin''s'
         when table_name = 'documents' then 'deleted except compliance templates'
         else 'DELETED'
       end as what_happens
from information_schema.tables
where table_schema = 'public' and table_type = 'BASE TABLE'
union all
select 'auth.users (logins)', (select count(*) from auth.users), 'deleted except the admin'
union all
select 'ADMIN CHECK: ' || coalesce((select u.email || ' is ' || coalesce(p.role, 'MISSING from public.users')
         from auth.users u left join public.users p on p.id::text = u.id::text
         where lower(u.email) = 'admin@kongila.io'), 'admin@kongila.io NOT FOUND'), null, 'must say super_admin'
order by 3, 1;
