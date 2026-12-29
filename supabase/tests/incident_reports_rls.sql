-- Run as postgres against a disposable database after applying all migrations.
-- Every fixture and change stays inside this transaction and is rolled back.
begin;

create function pg_temp.assert_true(condition boolean, test_name text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if condition is distinct from true then
    raise exception 'FAIL: %', test_name;
  end if;
  raise notice 'PASS: %', test_name;
end;
$$;

create function pg_temp.fixture_id(fixture_number integer)
returns uuid
language sql
immutable
security invoker
set search_path = ''
as $$
  select ('40000000-0000-4000-8000-'
    || pg_catalog.lpad(fixture_number::text, 12, '0'))::uuid;
$$;

create function pg_temp.expect_sqlstate(
  statement text,
  expected_state text,
  test_name text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  actual_state text;
begin
  begin
    execute statement;
  exception when others then
    get stacked diagnostics actual_state = returned_sqlstate;
    if actual_state <> expected_state then
      raise exception 'FAIL: % (expected SQLSTATE %, received %: %)',
        test_name, expected_state, actual_state, sqlerrm;
    end if;
    raise notice 'PASS: %', test_name;
    return;
  end;
  raise exception 'FAIL: % (expected SQLSTATE %, statement succeeded)',
    test_name, expected_state;
end;
$$;

create function pg_temp.assert_affected(
  statement text,
  expected_count bigint,
  test_name text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  actual_count bigint;
begin
  execute statement;
  get diagnostics actual_count = row_count;
  perform pg_temp.assert_true(
    actual_count = expected_count,
    test_name || ' (affected rows: ' || actual_count || ')'
  );
end;
$$;

create function pg_temp.set_subject(subject uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform pg_catalog.set_config(
    'request.jwt.claim.sub', coalesce(subject::text, ''), true
  );
  perform pg_catalog.set_config(
    'request.jwt.claims',
    case when subject is null then '{}'
      else pg_catalog.json_build_object(
        'sub', subject::text, 'role', 'authenticated'
      )::text
    end,
    true
  );
end;
$$;

create function pg_temp.photo_path(report_number integer, file_name text)
returns text
language sql
immutable
security invoker
set search_path = ''
as $$
  select pg_temp.fixture_id(report_number)::text || '/' || file_name;
$$;

select pg_temp.assert_true(
  not exists (select 1 from auth.users
    where id between pg_temp.fixture_id(1) and pg_temp.fixture_id(999))
  and not exists (select 1 from public.sites
    where id between pg_temp.fixture_id(1) and pg_temp.fixture_id(999))
  and not exists (select 1 from public.incident_reports
    where id between pg_temp.fixture_id(1) and pg_temp.fixture_id(999)),
  'reserved incident fixture ids are not in use'
);

select pg_temp.assert_true(
  (select count(*) = 2 and bool_and(relrowsecurity)
    from pg_catalog.pg_class where oid in (
      'public.incident_reports'::regclass, 'public.incident_photos'::regclass)),
  'RLS is enabled on incident reports and photos'
);
select pg_temp.assert_true(
  (select not public from storage.buckets where id = 'incident-photos'),
  'incident photos use a private Storage bucket'
);
select pg_temp.assert_true(
  not pg_catalog.has_table_privilege(api_role, table_name, 'DELETE')
  and not pg_catalog.has_table_privilege(api_role, table_name, 'TRUNCATE'),
  api_role || ' cannot delete or truncate ' || table_name
)
from (values ('anon'), ('authenticated'), ('service_role')) as roles(api_role)
cross join (values ('public.incident_reports'),
  ('public.incident_photos')) as tables(table_name);

insert into auth.users (id, email)
select pg_temp.fixture_id(number), (610000 + number)::text || '@example.invalid'
from pg_catalog.generate_series(1, 9) as fixtures(number);

insert into public.profiles (id, badge_number, role, is_active)
select pg_temp.fixture_id(number), (610000 + number)::text,
  role::public.user_role, is_active
from (values
  (1, 'agent', true), (2, 'agent', true),
  (3, 'supervisor', true), (4, 'admin', true),
  (5, 'agent', false), (6, 'supervisor', false),
  (7, 'admin', false), (9, 'agent', true)
) as fixtures(number, role, is_active);

insert into public.sites (id, name, latitude, longitude, is_active)
values
  (pg_temp.fixture_id(101), 'Incident fixture: open-session site', 45.5, -73.6, true),
  (pg_temp.fixture_id(102), 'Incident fixture: second assigned site', 45.5, -73.6, true),
  (pg_temp.fixture_id(103), 'Incident fixture: inactive site', 45.5, -73.6, false),
  (pg_temp.fixture_id(104), 'Incident fixture: inactive assignment', 45.5, -73.6, true);

insert into public.assignments (agent_id, site_id, is_active)
values
  (pg_temp.fixture_id(1), pg_temp.fixture_id(101), true),
  (pg_temp.fixture_id(1), pg_temp.fixture_id(102), true),
  (pg_temp.fixture_id(1), pg_temp.fixture_id(103), true),
  (pg_temp.fixture_id(1), pg_temp.fixture_id(104), false),
  (pg_temp.fixture_id(2), pg_temp.fixture_id(101), true),
  (pg_temp.fixture_id(5), pg_temp.fixture_id(101), true);

insert into public.work_sessions (id, agent_id, site_id, check_in_at, check_out_at)
values
  (pg_temp.fixture_id(201), pg_temp.fixture_id(1), pg_temp.fixture_id(101),
    '2000-01-01', null),
  (pg_temp.fixture_id(202), pg_temp.fixture_id(1), pg_temp.fixture_id(102),
    '2000-01-01', '2000-01-02'),
  (pg_temp.fixture_id(203), pg_temp.fixture_id(2), pg_temp.fixture_id(101),
    '2000-01-01', null);

insert into public.incident_reports (
  id, agent_id, site_id, title, description, category, severity, created_at, updated_at
) values
  (pg_temp.fixture_id(301), pg_temp.fixture_id(1), pg_temp.fixture_id(101),
    'Agent one report', 'First report body', 'intrusion', 'mineur', '2000-01-01', '2000-01-01'),
  (pg_temp.fixture_id(302), pg_temp.fixture_id(2), pg_temp.fixture_id(101),
    'Agent two report', 'Second report body', 'vol', 'modere', '2000-01-01', '2000-01-01'),
  (pg_temp.fixture_id(303), pg_temp.fixture_id(5), pg_temp.fixture_id(101),
    'Inactive agent report', 'Historical report body', 'autre', 'majeur', '2000-01-01', '2000-01-01'),
  ('40000000-0000-4000-8000-00000000030a', pg_temp.fixture_id(1), pg_temp.fixture_id(101),
    'Canonical key fixture', 'Fixture', 'autre', 'mineur', '2000-01-01', '2000-01-01');

-- Storage metadata only: no bytes are uploaded or deleted by this SQL suite.
insert into storage.objects (bucket_id, name) values
  ('incident-photos', pg_temp.photo_path(301, 'private-one.jpg')),
  ('incident-photos', pg_temp.photo_path(302, 'private-two.jpg')),
  ('incident-photos', pg_temp.photo_path(303, 'private-inactive.jpg')),
  ('incident-photos', pg_temp.photo_path(399, 'orphan.jpg')),
  ('incident-photos', pg_temp.photo_path(301, 'nested/private.jpg'));

insert into public.incident_photos (report_id, storage_path, uploaded_by)
values
  (pg_temp.fixture_id(301), pg_temp.photo_path(301, 'private-one.jpg'), pg_temp.fixture_id(1)),
  (pg_temp.fixture_id(302), pg_temp.photo_path(302, 'private-two.jpg'), pg_temp.fixture_id(2)),
  (pg_temp.fixture_id(303), pg_temp.photo_path(303, 'private-inactive.jpg'), pg_temp.fixture_id(5));

-- Simulate a policy installed by another application in the same project.
-- Restrictive incident safeguards must still hold, without affecting that bucket.
insert into storage.buckets (id, name, public)
values ('sentriq-incident-rls-fixture', 'sentriq-incident-rls-fixture', false);
create policy sentriq_incident_test_broad_access
on storage.objects for all to anon, authenticated using (true) with check (true);
insert into storage.objects (bucket_id, name)
values ('sentriq-incident-rls-fixture', pg_temp.photo_path(301, 'other-bucket.jpg'));

select pg_temp.assert_true(
  pg_catalog.enum_range(null::public.incident_category)::text
    = '{intrusion,vol,agression,incident_medical,dommage_materiel,suspicion,autre}'
  and pg_catalog.enum_range(null::public.incident_severity)::text
    = '{mineur,modere,majeur,critique}'
  and pg_catalog.enum_range(null::public.incident_status)::text
    = '{ouvert,en_cours,resolu,ferme}',
  'incident categories, severity and status retain their public values'
);

select pg_temp.expect_sqlstate(
  'insert into public.incident_photos (report_id, storage_path, uploaded_by) values (pg_temp.fixture_id(301), pg_temp.photo_path(302, ''wrong-report.jpg''), pg_temp.fixture_id(1))',
  '23514', 'database enforces the report-id prefix independently of RLS'
);
select pg_temp.expect_sqlstate(
  'delete from public.sites where id = pg_temp.fixture_id(101)',
  '23503', 'a referenced incident site cannot be deleted with its history'
);
select pg_temp.expect_sqlstate(
  'insert into public.incident_reports (agent_id, site_id, work_session_id, title, description, category, severity) values (pg_temp.fixture_id(1), pg_temp.fixture_id(101), pg_temp.fixture_id(299), ''Bad session'', ''Fixture'', ''autre'', ''mineur'')',
  '23503', 'a supplied work session must exist'
);

set local role anon;
select pg_temp.set_subject(null);
select pg_temp.expect_sqlstate('select * from public.incident_reports',
  '42501', 'anonymous callers cannot read reports');
select pg_temp.expect_sqlstate('select * from public.incident_photos',
  '42501', 'anonymous callers cannot read photo metadata');
select pg_temp.assert_true(
  not exists (select 1 from storage.objects
    where bucket_id = 'incident-photos' and name = pg_temp.photo_path(301, 'private-one.jpg')),
  'anonymous callers cannot read an incident file by exact key'
);
select pg_temp.assert_true(
  exists (select 1 from storage.objects where bucket_id = 'sentriq-incident-rls-fixture'
    and name = pg_temp.photo_path(301, 'other-bucket.jpg')),
  'the incidental bucket remains accessible under its own permissive policy'
);
select pg_temp.expect_sqlstate(
  'insert into storage.objects (bucket_id, name) values (''incident-photos'', pg_temp.photo_path(301, ''anonymous.jpg''))',
  '42501', 'anonymous uploads are denied despite a permissive policy'
);

set local role service_role;
select pg_temp.expect_sqlstate('select * from public.incident_reports',
  '42501', 'service_role has no direct report table access');
select pg_temp.expect_sqlstate('select * from public.incident_photos',
  '42501', 'service_role has no direct photo metadata table access');

set local role authenticated;
select pg_temp.set_subject(null);
select pg_temp.assert_true(
  not exists (select 1 from public.incident_reports)
  and not exists (select 1 from public.incident_photos),
  'authenticated role without a JWT subject cannot read incidents'
);

select pg_temp.set_subject(pg_temp.fixture_id(1));
select pg_temp.assert_true(
  (select count(*) = 1 and bool_and(agent_id = pg_temp.fixture_id(1))
    from public.incident_reports
    where id between pg_temp.fixture_id(301) and pg_temp.fixture_id(303))
  and (select count(*) = 1 and bool_and(report_id = pg_temp.fixture_id(301))
    from public.incident_photos
    where report_id between pg_temp.fixture_id(301) and pg_temp.fixture_id(303)),
  'an active agent reads only their own reports and photo metadata'
);

select pg_temp.assert_affected(
  'insert into public.incident_reports (site_id, title, description, category, severity) values (pg_temp.fixture_id(101), ''Agent-created incident with open session'', ''Authorized report'', ''agression'', ''critique'')',
  1, 'an active agent can report at an actively assigned site'
);
select pg_temp.assert_true(
  (select count(*) = 1 and bool_and(id is not null
      and agent_id = pg_temp.fixture_id(1) and status = 'ouvert'
      and work_session_id = pg_temp.fixture_id(201)
      and occurred_at = now() and created_at = now() and updated_at = now())
    from public.incident_reports where agent_id = pg_temp.fixture_id(1)
      and title = 'Agent-created incident with open session'),
  'reported identity, open status, same-site own session and timestamps are server-owned defaults'
);
select pg_temp.assert_affected(
  'insert into public.incident_reports (site_id, title, description, category, severity, occurred_at) values (pg_temp.fixture_id(102), ''Agent-created incident without same-site session'', ''Authorized report'', ''incident_medical'', ''modere'', ''2020-01-01'')',
  1, 'an active agent can report at another assigned site without checking in there'
);
select pg_temp.assert_true(
  (select count(*) = 1 and bool_and(work_session_id is null
      and occurred_at = '2020-01-01'::timestamptz)
    from public.incident_reports where agent_id = pg_temp.fixture_id(1)
      and title = 'Agent-created incident without same-site session'),
  'another-site open session and same-site closed session are not attached; explicit occurrence time persists'
);

select pg_temp.expect_sqlstate(
  pg_catalog.format(
    'insert into public.incident_reports (site_id, title, description, category, severity) values (pg_temp.fixture_id(%s), ''Denied report'', ''Fixture'', ''autre'', ''mineur'')',
    site_number
  ), '42501', label
)
from (values
  (103, 'inactive site rejects a report even with an active assignment'),
  (104, 'inactive assignment cannot authorize a report at an active site'),
  (199, 'a fabricated site id cannot authorize an incident report')
) as denied(site_number, label);

select pg_temp.expect_sqlstate(
  'insert into public.incident_reports (site_id, title, description, category, severity, '
    || field_name || ') values (pg_temp.fixture_id(101), ''Spoofed report'', ''Fixture'', ''autre'', ''mineur'', '
    || spoofed_value || ')',
  '42501', 'report insert cannot supply database-owned ' || field_name
)
from (values
  ('id', 'pg_temp.fixture_id(399)'), ('agent_id', 'pg_temp.fixture_id(2)'),
  ('work_session_id', 'pg_temp.fixture_id(203)'), ('status', '''ferme'''),
  ('created_at', '''1999-01-01'''), ('updated_at', '''1999-01-01''')
) as denied(field_name, spoofed_value);

select pg_temp.assert_affected(
  'update public.incident_reports set status = ''resolu'' where id = pg_temp.fixture_id(301)',
  0, 'an agent cannot change even their own incident status'
);
select pg_temp.expect_sqlstate(
  'update public.incident_reports set title = ''Rewritten'' where id = pg_temp.fixture_id(301)',
  '42501', 'an agent cannot rewrite report content'
);
select pg_temp.expect_sqlstate('delete from public.incident_reports where id = pg_temp.fixture_id(301)',
  '42501', 'an agent cannot delete a submitted report');

select pg_temp.set_subject(pg_temp.fixture_id(9));
select pg_temp.expect_sqlstate(
  'insert into public.incident_reports (site_id, title, description, category, severity) values (pg_temp.fixture_id(101), ''Unassigned report'', ''Fixture'', ''autre'', ''mineur'')',
  '42501', 'another agent assignment cannot authorize an unassigned agent');

select pg_temp.set_subject(pg_temp.fixture_id(2));
select pg_temp.assert_true(
  not exists (select 1 from public.incident_reports where id = pg_temp.fixture_id(301))
  and not exists (select 1 from public.incident_photos where report_id = pg_temp.fixture_id(301)),
  'knowing the report id cannot expose a different author’s report or photo links'
);

select pg_temp.set_subject(pg_temp.fixture_id(5));
select pg_temp.assert_true(
  not exists (select 1 from public.incident_reports where id = pg_temp.fixture_id(303))
  and not exists (select 1 from public.incident_photos where report_id = pg_temp.fixture_id(303)),
  'an inactive agent loses access even to their own historical incidents'
);
select pg_temp.expect_sqlstate(
  'insert into public.incident_reports (site_id, title, description, category, severity) values (pg_temp.fixture_id(101), ''Inactive author'', ''Fixture'', ''autre'', ''mineur'')',
  '42501', 'an inactive assigned agent cannot submit an incident');

select pg_temp.set_subject(pg_temp.fixture_id(8));
select pg_temp.assert_true(
  not exists (select 1 from public.incident_reports)
  and not exists (select 1 from public.incident_photos),
  'an unprovisioned user has no access to incident data'
);

do $$
declare
  inactive_staff integer;
begin
  for inactive_staff in select unnest(array[6, 7]) loop
    perform pg_temp.set_subject(pg_temp.fixture_id(inactive_staff));
    perform pg_temp.assert_true(
      not exists (select 1 from public.incident_reports)
      and not exists (select 1 from public.incident_photos)
      and not exists (select 1 from storage.objects
        where bucket_id = 'incident-photos'),
      'inactive staff ' || inactive_staff || ' cannot read incidents or photos'
    );
    perform pg_temp.assert_affected(
      'update public.incident_reports set status = ''resolu'' where id = pg_temp.fixture_id(301)',
      0, 'inactive staff ' || inactive_staff || ' cannot update status'
    );
  end loop;
end;
$$;

select pg_temp.set_subject(pg_temp.fixture_id(3));
select pg_temp.assert_true(
  (select count(*) = 3 from public.incident_reports
    where id between pg_temp.fixture_id(301) and pg_temp.fixture_id(303))
  and (select count(*) = 3 from public.incident_photos
    where report_id between pg_temp.fixture_id(301) and pg_temp.fixture_id(303)),
  'an active supervisor reads all fixture incidents, including inactive authors'
);
select pg_temp.assert_affected(
  'update public.incident_reports set status = ''en_cours'' where id = pg_temp.fixture_id(301)',
  1, 'an active supervisor can change an incident status'
);
select pg_temp.assert_true(
  (select status = 'en_cours' and title = 'Agent one report'
    and agent_id = pg_temp.fixture_id(1) and updated_at = now()
    and created_at = '2000-01-01'::timestamptz
    from public.incident_reports where id = pg_temp.fixture_id(301)),
  'a status change stamps updated_at without modifying report history'
);
select pg_temp.expect_sqlstate(
  'update public.incident_reports set description = ''Rewritten'' where id = pg_temp.fixture_id(301)',
  '42501', 'a supervisor cannot rewrite an incident description'
);
select pg_temp.expect_sqlstate(
  'insert into public.incident_reports (site_id, title, description, category, severity) values (pg_temp.fixture_id(101), ''Staff report'', ''Fixture'', ''autre'', ''mineur'')',
  '42501', 'a supervisor cannot create an agent incident'
);

select pg_temp.set_subject(pg_temp.fixture_id(4));
select pg_temp.assert_true(
  (select count(*) = 3 from public.incident_reports
    where id between pg_temp.fixture_id(301) and pg_temp.fixture_id(303))
  and (select count(*) = 3 from public.incident_photos
    where report_id between pg_temp.fixture_id(301) and pg_temp.fixture_id(303)),
  'an active admin reads all fixture incidents and photo metadata'
);
select pg_temp.assert_affected(
  'update public.incident_reports set status = ''en_cours'' where id = pg_temp.fixture_id(302)',
  1, 'an active admin can change the status of another report'
);
select pg_temp.expect_sqlstate(
  'update public.incident_reports set updated_at = ''2099-01-01'' where id = pg_temp.fixture_id(302)',
  '42501', 'an app admin cannot overwrite audit timestamps'
);
select pg_temp.expect_sqlstate('delete from public.incident_reports where id = pg_temp.fixture_id(301)',
  '42501', 'an app admin cannot delete report history');

-- Exercise the same object-key access rules with the broad Storage policy active.
select pg_temp.set_subject(null);
select pg_temp.assert_true(
  not exists (select 1 from storage.objects where bucket_id = 'incident-photos'),
  'a missing JWT subject cannot read incident files despite a permissive policy'
);
select pg_temp.set_subject(pg_temp.fixture_id(1));
select pg_temp.assert_true(
  (select count(*) = 1 from storage.objects
    where bucket_id = 'incident-photos'
      and name in (pg_temp.photo_path(301, 'private-one.jpg'),
        pg_temp.photo_path(302, 'private-two.jpg'),
        pg_temp.photo_path(303, 'private-inactive.jpg'),
        pg_temp.photo_path(399, 'orphan.jpg'),
        pg_temp.photo_path(301, 'nested/private.jpg'))),
  'an agent sees only valid keys on their own reports despite a permissive policy'
);
select pg_temp.expect_sqlstate(
  'insert into public.incident_photos (report_id, storage_path) values (pg_temp.fixture_id(301), pg_temp.photo_path(301, ''not-uploaded.jpg''))',
  '42501', 'an agent cannot add a photo link before upload');
select pg_temp.expect_sqlstate(
  'insert into public.incident_photos (report_id, storage_path) values (pg_temp.fixture_id(301), pg_temp.photo_path(301, ''other-bucket.jpg''))',
  '42501', 'a matching object in another bucket does not authorize a photo link');
select pg_temp.expect_sqlstate(
  'insert into public.incident_photos (report_id, storage_path) values (pg_temp.fixture_id(302), pg_temp.photo_path(302, ''private-two.jpg''))',
  '42501', 'an agent cannot attach photo metadata to another agent report');
select pg_temp.expect_sqlstate(
  'insert into public.incident_photos (report_id, storage_path) values (pg_temp.fixture_id(301), pg_temp.photo_path(302, ''private-two.jpg''))',
  '42501', 'photo metadata cannot link another report prefix to an own report');
select pg_temp.expect_sqlstate(
  'insert into public.incident_photos (report_id, storage_path, uploaded_by) values (pg_temp.fixture_id(301), pg_temp.photo_path(301, ''private-one.jpg''), pg_temp.fixture_id(2))',
  '42501', 'clients cannot override uploaded_by');

select pg_temp.assert_affected(
  'insert into storage.objects (bucket_id, name) values (''incident-photos'', pg_temp.photo_path(301, ''own-photo_01.jpg''))',
  1, 'an active agent can upload a new object to their own report prefix'
);
select pg_temp.assert_true(
  (select count(*) = 1 from storage.objects
    where bucket_id = 'incident-photos' and name = pg_temp.photo_path(301, 'own-photo_01.jpg'))
  and not exists (select 1 from public.incident_photos
    where storage_path = pg_temp.photo_path(301, 'own-photo_01.jpg')),
  'own Storage access does not require a photo row before upload completes'
);
select pg_temp.assert_affected(
  'insert into public.incident_photos (report_id, storage_path) values (pg_temp.fixture_id(301), pg_temp.photo_path(301, ''own-photo_01.jpg''))',
  1, 'the author can attach metadata to their uploaded object'
);
select pg_temp.assert_true(
  (select id is not null and uploaded_by = pg_temp.fixture_id(1) and created_at = now()
    from public.incident_photos where storage_path = pg_temp.photo_path(301, 'own-photo_01.jpg')),
  'photo metadata records current uploader and database timestamps'
);
select pg_temp.expect_sqlstate(
  'insert into public.incident_photos (report_id, storage_path) values (pg_temp.fixture_id(301), pg_temp.photo_path(301, ''own-photo_01.jpg''))',
  '23505', 'a Storage key can be linked only once'
);

select pg_temp.expect_sqlstate(
  pg_catalog.format('insert into storage.objects (bucket_id, name) values (''incident-photos'', %L)', object_key),
  '42501', label
)
from (values
  (pg_temp.photo_path(302, 'cross-author.jpg'), 'another author prefix cannot be used to upload'),
  (pg_temp.photo_path(399, 'not-a-report.jpg'), 'a missing report cannot be used to upload'),
  (pg_temp.photo_path(301, 'nested/path.jpg'), 'additional folder path cannot be used to upload'),
  (pg_temp.photo_path(301, '..'), 'dot-dot segments cannot be used to upload'),
  (pg_temp.photo_path(301, '.hidden.jpg'), 'a leading dot cannot be used to upload'),
  (pg_temp.photo_path(301, repeat('a', 201)), 'a filename longer than 200 characters is denied'),
  ('40000000-0000-4000-8000-00000000030A/uppercase.jpg', 'an uppercase UUID lookalike cannot be used to upload'),
  ('40000000000040008000000000000301/unhyphenated.jpg', 'an unhyphenated UUID cannot be used to upload'),
  ('not-a-uuid/photo.jpg', 'a malformed report prefix is denied without a cast error')
) as denied(object_key, label);

select pg_temp.assert_affected(
  'update storage.objects set name = pg_temp.photo_path(301, ''renamed.jpg'') where bucket_id = ''incident-photos'' and name = pg_temp.photo_path(301, ''own-photo_01.jpg'')',
  0, 'an author cannot overwrite or rename an incident object despite a permissive policy'
);
select pg_temp.expect_sqlstate(
  'insert into storage.objects (bucket_id, name) values (''incident-photos'', pg_temp.photo_path(301, ''own-photo_01.jpg'')) on conflict (bucket_id, name) do update set name = excluded.name',
  '42501', 'an author cannot bypass the Storage update restriction by upsert'
);
do $$
begin
  begin
    perform pg_temp.assert_affected(
      'delete from storage.objects where bucket_id = ''incident-photos'' and name = pg_temp.photo_path(301, ''own-photo_01.jpg'')',
      0, 'an author cannot delete an incident object despite a permissive policy'
    );
  exception when insufficient_privilege then
    raise notice 'PASS: the managed Storage layer denies direct object deletion';
  end;
end;
$$;
select pg_temp.assert_true(
  exists (select 1 from storage.objects
    where bucket_id = 'incident-photos' and name = pg_temp.photo_path(301, 'own-photo_01.jpg')),
  'the uploaded object remains after attempted overwrite and deletion'
);

select pg_temp.set_subject(pg_temp.fixture_id(5));
select pg_temp.assert_true(
  not exists (select 1 from storage.objects where bucket_id = 'incident-photos'
    and name = pg_temp.photo_path(303, 'private-inactive.jpg')),
  'an inactive author cannot read their own incident object');
select pg_temp.expect_sqlstate(
  'insert into storage.objects (bucket_id, name) values (''incident-photos'', pg_temp.photo_path(303, ''inactive-author.jpg''))',
  '42501', 'an inactive author cannot upload another incident object');

select pg_temp.set_subject(pg_temp.fixture_id(3));
select pg_temp.assert_true(
  (select count(*) = 3 from storage.objects where bucket_id = 'incident-photos'
    and name in (pg_temp.photo_path(301, 'private-one.jpg'),
      pg_temp.photo_path(302, 'private-two.jpg'), pg_temp.photo_path(303, 'private-inactive.jpg')))
  and not exists (select 1 from storage.objects where bucket_id = 'incident-photos'
    and name in (pg_temp.photo_path(399, 'orphan.jpg'), pg_temp.photo_path(301, 'nested/private.jpg'))),
  'a supervisor reads valid report objects but not orphan or malformed objects'
);
select pg_temp.expect_sqlstate(
  'insert into storage.objects (bucket_id, name) values (''incident-photos'', pg_temp.photo_path(301, ''supervisor.jpg''))',
  '42501', 'staff read access does not grant incident object upload');

select pg_temp.set_subject(pg_temp.fixture_id(4));
select pg_temp.assert_true(
  (select count(*) = 3 from storage.objects where bucket_id = 'incident-photos'
    and name in (pg_temp.photo_path(301, 'private-one.jpg'),
      pg_temp.photo_path(302, 'private-two.jpg'), pg_temp.photo_path(303, 'private-inactive.jpg'))),
  'an active admin can read incident objects from every author'
);
select pg_temp.assert_affected(
  'update storage.objects set name = pg_temp.photo_path(302, ''admin-rename.jpg'') where bucket_id = ''incident-photos'' and name = pg_temp.photo_path(302, ''private-two.jpg'')',
  0, 'an app admin cannot rename incident objects');

reset role;
delete from public.incident_reports where id = pg_temp.fixture_id(301);
select pg_temp.assert_true(
  not exists (select 1 from public.incident_photos where report_id = pg_temp.fixture_id(301))
  and exists (select 1 from storage.objects where bucket_id = 'incident-photos'
    and name = pg_temp.photo_path(301, 'private-one.jpg')),
  'owner maintenance cascades photo metadata only, not Storage objects'
);

select 'All incident schema, RLS and Storage policy checks passed; rolling back fixtures.' as result;
rollback;
