-- Run only on a disposable database as postgres; every fixture is rolled back.
begin;

create function pg_temp.assert_true(condition boolean, test_name text)
returns void language plpgsql set search_path = '' as $$
begin
  if condition is distinct from true then raise exception 'FAIL: %', test_name; end if;
  raise notice 'PASS: %', test_name;
end;
$$;
create function pg_temp.set_subject(subject uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(subject::text, ''), true);
end;
$$;

insert into auth.users(id,email) values
  ('50000000-0000-4000-8000-000000000001','710001@example.invalid'),
  ('50000000-0000-4000-8000-000000000002','710002@example.invalid'),
  ('50000000-0000-4000-8000-000000000003','710003@example.invalid');
insert into public.profiles(id,badge_number,role) values
  ('50000000-0000-4000-8000-000000000001','710001','agent'),
  ('50000000-0000-4000-8000-000000000002','710002','agent'),
  ('50000000-0000-4000-8000-000000000003','710003','supervisor');
insert into public.sites(id,name,latitude,longitude,is_active) values
  ('50000000-0000-4000-8000-000000000010','Incident history archived site',45.5,-73.6,false);
insert into public.incident_reports(id,agent_id,site_id,title,description,category,severity,created_at)
select ('50000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  '50000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000010',
  'Paged fixture '||n,'Private body','autre','mineur','2000-01-01T00:00:00Z'::timestamptz
from generate_series(100,122) as fixture(n);
insert into public.incident_reports(id,agent_id,site_id,title,description,category,severity)
values ('50000000-0000-4000-8000-000000000200','50000000-0000-4000-8000-000000000002',
  '50000000-0000-4000-8000-000000000010','Other author','Private other body','autre','mineur');
insert into public.incident_photos(report_id,storage_path,uploaded_by) values
  ('50000000-0000-4000-8000-000000000122','50000000-0000-4000-8000-000000000122/history.png','50000000-0000-4000-8000-000000000001');

select pg_temp.assert_true(not has_function_privilege('anon','public.read_own_incident_reports(timestamptz,uuid)','EXECUTE'), 'anonymous RPC execution is revoked');
select pg_temp.assert_true(not has_function_privilege('service_role','public.read_own_incident_reports(timestamptz,uuid)','EXECUTE'), 'service-role RPC execution is revoked');

set local role authenticated;
select pg_temp.set_subject('50000000-0000-4000-8000-000000000001');
do $$
declare first_page jsonb; second_page jsonb;
begin
  first_page := public.read_own_incident_reports();
  second_page := public.read_own_incident_reports('2000-01-01T00:00:00Z','50000000-0000-4000-8000-000000000103');
  perform pg_temp.assert_true(jsonb_array_length(first_page->'reports')=20 and (first_page->>'has_more')::boolean,'first page is bounded with a continuation');
  perform pg_temp.assert_true(first_page->'reports'->0->>'id'='50000000-0000-4000-8000-000000000122','equal timestamps use descending IDs');
  perform pg_temp.assert_true(first_page->'reports'->19->>'id'='50000000-0000-4000-8000-000000000103','first page boundary is deterministic');
  perform pg_temp.assert_true(jsonb_array_length(second_page->'reports')=3 and not (second_page->>'has_more')::boolean,'second page has the remaining rows');
  perform pg_temp.assert_true(second_page->'reports'->0->>'id'='50000000-0000-4000-8000-000000000102','cursor is exclusive');
  perform pg_temp.assert_true(first_page->'reports'->0->>'site_name'='Incident history archived site','own historical site label is available without widening site RLS');
  perform pg_temp.assert_true(not exists(select 1 from public.sites where id='50000000-0000-4000-8000-000000000010'),'inactive site remains directly hidden');
  perform pg_temp.assert_true(jsonb_array_length(first_page->'reports'->0->'photos')=1,'photo identifiers appear on the correct report');
  perform pg_temp.assert_true(not (first_page->'reports'->0->'photos'->0 ? 'storage_path'),'storage object paths are not returned');
  perform pg_temp.assert_true(first_page::text not like '%Other author%','other authors are not returned');
  begin
    perform public.read_own_incident_reports(null,'50000000-0000-4000-8000-000000000001');
    raise exception 'FAIL: partial cursor allowed';
  exception when invalid_parameter_value then
    raise notice 'PASS: partial pagination cursor is rejected';
  end;
end;
$$;

select pg_temp.set_subject('50000000-0000-4000-8000-000000000003');
do $$ begin
  begin
    perform public.read_own_incident_reports();
    raise exception 'FAIL: supervisor allowed';
  exception when insufficient_privilege then raise notice 'PASS: supervisor cannot use the own-agent history RPC'; end;
end; $$;

reset role;
update public.profiles set is_active=false where id='50000000-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.set_subject('50000000-0000-4000-8000-000000000001');
do $$ begin
  begin
    perform public.read_own_incident_reports();
    raise exception 'FAIL: inactive agent allowed';
  exception when insufficient_privilege then raise notice 'PASS: inactive agent cannot use own history'; end;
end; $$;

reset role;
select 'All own incident history and pagination checks passed; rolling back fixtures.' as result;
rollback;
