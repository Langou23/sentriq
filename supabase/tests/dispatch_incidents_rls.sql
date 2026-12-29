-- Run only on a disposable database as postgres; all fixtures are rolled back.
begin;

create function pg_temp.assert_true(condition boolean, test_name text)
returns void language plpgsql set search_path = '' as $$
begin
  if condition is distinct from true then raise exception 'FAIL: %', test_name; end if;
  raise notice 'PASS: %', test_name;
end;
$$;
create function pg_temp.expect_sqlstate(statement text, expected text, test_name text)
returns void language plpgsql set search_path = '' as $$
declare actual text;
begin
  begin execute statement;
  exception when others then get stacked diagnostics actual = returned_sqlstate; end;
  if actual is distinct from expected then
    raise exception 'FAIL: % (expected %, got %)', test_name, expected, coalesce(actual, 'success');
  end if;
  raise notice 'PASS: %', test_name;
end;
$$;
create function pg_temp.assert_affected(statement text, expected integer, test_name text)
returns void language plpgsql set search_path = '' as $$
declare affected integer;
begin
  execute statement;
  get diagnostics affected = row_count;
  perform pg_temp.assert_true(affected = expected, test_name);
end;
$$;
create function pg_temp.fixture_id(suffix integer)
returns uuid language sql immutable set search_path = '' as $$
  select ('60000000-0000-4000-8000-' || lpad(suffix::text, 12, '0'))::uuid;
$$;
create function pg_temp.set_subject(subject uuid)
returns void language plpgsql set search_path = '' as $$
begin perform set_config('request.jwt.claim.sub', coalesce(subject::text, ''), true); end;
$$;

select pg_temp.assert_true(not exists(select 1 from public.incident_reports), 'the disposable database contains no existing incidents');
insert into auth.users (id, email)
select pg_temp.fixture_id(n), '72000' || n::text || '@example.invalid'
from generate_series(1,7) as fixture(n);
insert into public.profiles (id,badge_number,first_name,last_name,role,is_active) values
  (pg_temp.fixture_id(1),'720001','First','Agent','agent',true),
  (pg_temp.fixture_id(2),'720002','Archived','Agent','agent',false),
  (pg_temp.fixture_id(3),'720003','Active','Supervisor','supervisor',true),
  (pg_temp.fixture_id(4),'720004','Active','Admin','admin',true),
  (pg_temp.fixture_id(5),'720005','Inactive','Supervisor','supervisor',false),
  (pg_temp.fixture_id(6),'720006','Inactive','Admin','admin',false);
insert into public.sites (id,name,address,latitude,longitude,is_active) values
  (pg_temp.fixture_id(10),'Staff follow-up demo site','Fictional address',45.5,-73.6,true),
  (pg_temp.fixture_id(11),'Archived follow-up demo site','Archived fictional address',45.6,-73.7,false);
insert into public.work_sessions (id,agent_id,site_id,check_in_at,check_out_at) values
  (pg_temp.fixture_id(20),pg_temp.fixture_id(1),pg_temp.fixture_id(10),'2000-01-01','2000-01-02'),
  (pg_temp.fixture_id(21),pg_temp.fixture_id(2),pg_temp.fixture_id(11),'2000-01-01','2000-01-02'),
  (pg_temp.fixture_id(22),pg_temp.fixture_id(1),pg_temp.fixture_id(11),'2000-01-01','2000-01-02');
insert into public.incident_reports (
  id,agent_id,site_id,work_session_id,title,description,category,severity,occurred_at,created_at,updated_at
)
select pg_temp.fixture_id(n), pg_temp.fixture_id(1),pg_temp.fixture_id(10),pg_temp.fixture_id(20),
  'Staff page fixture '||n, 'Own shift body','suspicion','modere','2000-01-01T12:00:00Z','2000-01-01T13:00:00Z','2000-01-01T13:00:00Z'
from generate_series(100,122) as fixture(n);
insert into public.incident_reports (
  id,agent_id,site_id,work_session_id,title,description,category,severity,status,occurred_at
) values
  (pg_temp.fixture_id(200),pg_temp.fixture_id(2),pg_temp.fixture_id(11),pg_temp.fixture_id(21),
    'Archived author and site','Historical body','vol','majeur','en_cours','1999-01-01'),
  (pg_temp.fixture_id(201),pg_temp.fixture_id(1),pg_temp.fixture_id(10),null,
    'Without a shift','No shift body','autre','mineur','resolu','1998-01-01'),
  (pg_temp.fixture_id(202),pg_temp.fixture_id(1),pg_temp.fixture_id(10),pg_temp.fixture_id(21),
    'Mismatched historical author','Legacy invalid reference','autre','mineur','ferme','1997-01-01'),
  (pg_temp.fixture_id(203),pg_temp.fixture_id(1),pg_temp.fixture_id(10),pg_temp.fixture_id(22),
    'Mismatched historical site','Legacy invalid reference','autre','mineur','ferme','1996-01-01');
-- Metadata fixtures only; this SQL never uploads or deletes physical files.
insert into public.incident_photos (id,report_id,storage_path,uploaded_by,created_at) values
  (pg_temp.fixture_id(300),pg_temp.fixture_id(122),pg_temp.fixture_id(122)::text||'/one.png',pg_temp.fixture_id(1),'2000-01-01'),
  (pg_temp.fixture_id(301),pg_temp.fixture_id(200),pg_temp.fixture_id(200)::text||'/two.png',pg_temp.fixture_id(2),'2000-01-02');

select pg_temp.assert_true(
  not has_function_privilege('anon','public.read_staff_incident_reports(public.incident_status,timestamptz,uuid)','EXECUTE')
  and not has_function_privilege('anon','public.read_staff_incident_report(uuid)','EXECUTE'),
  'anonymous execution of both staff readers is revoked'
);
select pg_temp.assert_true(
  not has_function_privilege('service_role','public.read_staff_incident_reports(public.incident_status,timestamptz,uuid)','EXECUTE')
  and not has_function_privilege('service_role','public.read_staff_incident_report(uuid)','EXECUTE'),
  'service-role execution of the staff readers is revoked'
);
select pg_temp.assert_true(
  has_function_privilege('authenticated','public.read_staff_incident_reports(public.incident_status,timestamptz,uuid)','EXECUTE')
  and has_function_privilege('authenticated','public.read_staff_incident_report(uuid)','EXECUTE'),
  'authenticated execution is subject to the fresh profile guard'
);
select pg_temp.assert_true(
  not has_function_privilege('authenticated','public.enforce_incident_status_progression()','EXECUTE'),
  'the lifecycle trigger is not a callable client API'
);

set local role authenticated;
select pg_temp.set_subject(pg_temp.fixture_id(3));
do $$
declare first_page jsonb; second_page jsonb; detail jsonb; filtered jsonb;
begin
  first_page := public.read_staff_incident_reports();
  second_page := public.read_staff_incident_reports(null,'2000-01-01T12:00:00Z',pg_temp.fixture_id(103));
  perform pg_temp.assert_true(jsonb_array_length(first_page->'reports')=20 and (first_page->>'has_more')::boolean,'the first staff page is bounded to 20 with continuation');
  perform pg_temp.assert_true(first_page->'reports'->0->>'id'=pg_temp.fixture_id(122)::text,'equal occurrence timestamps use descending report IDs');
  perform pg_temp.assert_true(first_page->'reports'->19->>'id'=pg_temp.fixture_id(103)::text,'the first page has a deterministic last row');
  perform pg_temp.assert_true(jsonb_array_length(second_page->'reports')=7 and not (second_page->>'has_more')::boolean,'the next page contains all remaining reports');
  perform pg_temp.assert_true(second_page->'reports'->0->>'id'=pg_temp.fixture_id(102)::text,'the staff cursor is exclusive');
  perform pg_temp.assert_true(first_page->'reports'->0->'agent'->>'badge_number'='720001','each list entry identifies the author with a numeric badge string');
  perform pg_temp.assert_true(first_page->'reports'->0->'work_session'->>'id'=pg_temp.fixture_id(20)::text,'matching shift identifiers support grouping without merging chronology');
  perform pg_temp.assert_true((first_page->'reports'->0->>'photo_count')::integer=1,'the list includes the number of attachments');
  perform pg_temp.assert_true(not ((first_page->'reports'->0) ? 'description'),'the list does not preload full incident bodies');
  perform pg_temp.assert_true(first_page::text not like '%storage_path%' and first_page::text not like '%check_in_lat%','the list contains neither object keys nor GPS observations');
  filtered := public.read_staff_incident_reports('en_cours');
  perform pg_temp.assert_true(jsonb_array_length(filtered->'reports')=1 and not (filtered->>'has_more')::boolean,'the status filter is applied before pagination');
  perform pg_temp.assert_true(filtered->'reports'->0->'agent'->>'first_name'='Archived','historical inactive author names remain readable to staff');
  perform pg_temp.assert_true(filtered->'reports'->0->'site'->>'name'='Archived follow-up demo site','historical inactive site names remain readable to staff');
  perform pg_temp.assert_true(not exists(select 1 from public.sites where id=pg_temp.fixture_id(11)),'historical labels do not widen direct site-table access');
  filtered := public.read_staff_incident_reports('ouvert','2000-01-01T12:00:00Z',pg_temp.fixture_id(103));
  perform pg_temp.assert_true(jsonb_array_length(filtered->'reports')=3,'the cursor and status filter compose without unrelated statuses');
  detail := public.read_staff_incident_report(pg_temp.fixture_id(200))->'report';
  perform pg_temp.assert_true(detail->>'description'='Historical body' and detail ? 'created_at' and detail ? 'updated_at','the detail contains the report body and audit timestamps');
  perform pg_temp.assert_true(detail->'site'->>'address'='Archived fictional address','the incident detail includes the historical site address');
  perform pg_temp.assert_true(detail->'work_session'->>'check_out_at' is not null,'closed shifts retain their start and end timestamps');
  perform pg_temp.assert_true(jsonb_array_length(detail->'photos')=1 and detail->'photos'->0->>'id'=pg_temp.fixture_id(301)::text,'the detail includes its own photo identifiers');
  perform pg_temp.assert_true(detail->'photos'->0->'uploaded_by'->>'badge_number'='720002','photo uploader metadata remains available for historical accounts');
  perform pg_temp.assert_true(detail::text not like '%storage_path%' and detail::text not like '%/two.png%' and detail::text not like '%email%','the detail excludes object keys, bearer URLs, and Auth email data');
  perform pg_temp.assert_true((public.read_staff_incident_report(pg_temp.fixture_id(201))->'report'->'work_session')='null'::jsonb,'reports without a work session remain explicitly unlinked');
  perform pg_temp.assert_true((public.read_staff_incident_report(pg_temp.fixture_id(202))->'report'->'work_session')='null'::jsonb,'a mismatched session author is never exposed as the report shift');
  perform pg_temp.assert_true((public.read_staff_incident_report(pg_temp.fixture_id(203))->'report'->'work_session')='null'::jsonb,'a mismatched session site is never exposed as the report shift');
  perform pg_temp.assert_true((public.read_staff_incident_report(pg_temp.fixture_id(999))->'report')='null'::jsonb,'a missing report produces an explicit null detail');
end;
$$;
select pg_temp.expect_sqlstate('select public.read_staff_incident_reports(null,now(),null)','22023','a timestamp-only staff cursor is rejected');
select pg_temp.expect_sqlstate('select public.read_staff_incident_reports(null,null,pg_temp.fixture_id(100))','22023','an ID-only staff cursor is rejected');

-- The current stored role and active flag, not editable JWT metadata, decide access.
do $$ declare subject integer; begin
  foreach subject in array array[1,2,5,6,7] loop
    perform pg_temp.set_subject(pg_temp.fixture_id(subject));
    perform pg_temp.expect_sqlstate('select public.read_staff_incident_reports()','42501','list denied for non-staff or inactive fixture '||subject);
    perform pg_temp.expect_sqlstate('select public.read_staff_incident_report(pg_temp.fixture_id(100))','42501','detail denied for non-staff or inactive fixture '||subject);
  end loop;
  perform pg_temp.set_subject(null);
  perform pg_temp.expect_sqlstate('select public.read_staff_incident_reports()','42501','a missing JWT subject cannot read staff history');
end; $$;

select pg_temp.set_subject(pg_temp.fixture_id(4));
select pg_temp.assert_true((public.read_staff_incident_report(pg_temp.fixture_id(200))->'report'->'agent'->>'id')=pg_temp.fixture_id(2)::text,'an active admin reads another agent historical detail');
select pg_temp.assert_true(jsonb_array_length(public.read_staff_incident_reports('ferme')->'reports')=2,'an active admin reads the filtered closed list');

select pg_temp.set_subject(pg_temp.fixture_id(3));
select pg_temp.expect_sqlstate('update public.incident_reports set status=''resolu'' where id=pg_temp.fixture_id(100)','23514','staff cannot skip an open incident directly to resolved');
select pg_temp.assert_affected('update public.incident_reports set status=''en_cours'' where id=pg_temp.fixture_id(100) and status=''ouvert''',1,'a supervisor advances open to in progress');
select pg_temp.assert_true((select updated_at>'2000-01-01T13:00:00Z'::timestamptz and description='Own shift body' from public.incident_reports where id=pg_temp.fixture_id(100)),'status advancement stamps updated_at while preserving incident content');
select pg_temp.expect_sqlstate('update public.incident_reports set status=''ouvert'' where id=pg_temp.fixture_id(100)','23514','staff cannot move an incident backwards');
select pg_temp.assert_affected('update public.incident_reports set status=''resolu'' where id=pg_temp.fixture_id(100) and status=''en_cours''',1,'a supervisor advances in progress to resolved');
select pg_temp.assert_affected('update public.incident_reports set status=''resolu'' where id=pg_temp.fixture_id(100) and status=''en_cours''',0,'an outdated expected status cannot overwrite a concurrent advancement');
select pg_temp.set_subject(pg_temp.fixture_id(4));
select pg_temp.assert_affected('update public.incident_reports set status=''ferme'' where id=pg_temp.fixture_id(100) and status=''resolu''',1,'an admin advances resolved to closed');
select pg_temp.expect_sqlstate('update public.incident_reports set status=''en_cours'' where id=pg_temp.fixture_id(100)','23514','a closed report cannot be reopened by a client');
select pg_temp.assert_affected('update public.incident_reports set status=''ferme'' where id=pg_temp.fixture_id(100)',1,'a repeated unchanged status is allowed without advancing again');
select pg_temp.expect_sqlstate('update public.incident_reports set title=''Altered'' where id=pg_temp.fixture_id(100)','42501','staff cannot alter report content');
select pg_temp.expect_sqlstate('delete from public.incident_reports where id=pg_temp.fixture_id(100)','42501','staff cannot delete incident history');
select pg_temp.set_subject(pg_temp.fixture_id(1));
select pg_temp.assert_affected('update public.incident_reports set status=''en_cours'' where id=pg_temp.fixture_id(101)',0,'an agent cannot advance the status of their own report');
select pg_temp.set_subject(pg_temp.fixture_id(5));
select pg_temp.assert_affected('update public.incident_reports set status=''en_cours'' where id=pg_temp.fixture_id(101)',0,'an inactive supervisor cannot advance an incident');

reset role;
update public.profiles set is_active=false where id=pg_temp.fixture_id(3);
set local role authenticated;
select pg_temp.set_subject(pg_temp.fixture_id(3));
select pg_temp.expect_sqlstate('select public.read_staff_incident_reports()','42501','staff access is revoked immediately when the stored profile becomes inactive');
select pg_temp.expect_sqlstate('select public.read_staff_incident_report(pg_temp.fixture_id(100))','42501','detail access rechecks the active profile on every call');

reset role;
select 'All staff incident history and lifecycle checks passed; rolling back fixtures.' as result;
rollback;
