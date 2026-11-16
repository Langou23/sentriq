-- Run as postgres after all migrations on an empty, disposable database.
-- Every fixture and changed setting is rolled back.
begin;

set local time zone 'Pacific/Honolulu';

create function pg_temp.assert_true(condition boolean, test_name text)
returns void language plpgsql security invoker set search_path = ''
as $$
begin
  if condition is distinct from true then
    raise exception 'FAIL: %', test_name;
  end if;
  raise notice 'PASS: %', test_name;
end;
$$;

create function pg_temp.assert_dispatch_denied(test_name text)
returns void language plpgsql security invoker set search_path = ''
as $$
begin
  begin
    perform public.read_dispatch_timekeeping();
  exception when insufficient_privilege then
    raise notice 'PASS: %', test_name;
    return;
  end;
  raise exception 'FAIL: % (expected SQLSTATE 42501)', test_name;
end;
$$;

create function pg_temp.fixture_id(number integer)
returns uuid language sql immutable security invoker set search_path = ''
as $$
  select ('30000000-0000-4000-8000-'
    || pg_catalog.lpad(number::text, 12, '0'))::uuid;
$$;

create function pg_temp.set_subject(subject uuid)
returns void language plpgsql security invoker set search_path = ''
as $$
begin
  perform pg_catalog.set_config(
    'request.jwt.claim.sub', coalesce(subject::text, ''), true
  );
  perform pg_catalog.set_config(
    'request.jwt.claims', case when subject is null then '{}'
      else pg_catalog.json_build_object(
        'sub', subject::text, 'role', 'authenticated'
      )::text
    end, true
  );
end;
$$;

select pg_temp.assert_true(
  not exists (select 1 from public.work_sessions),
  '01 - use an empty work-session table on a disposable database'
);
select pg_temp.assert_true(
  (select p.prosecdef and p.provolatile = 's' and p.pronargs = 0
      and p.prorettype = 'jsonb'::regtype
      and pg_catalog.pg_get_userbyid(p.proowner) = 'postgres'
      and exists (select 1 from pg_catalog.unnest(p.proconfig) as setting
        where setting in ('search_path=""', 'search_path='))
    from pg_catalog.pg_proc as p
    where p.oid = 'public.read_dispatch_timekeeping()'::regprocedure),
  '02 - the RPC is a stable, parameterless definer with a pinned search path'
);
select pg_temp.assert_true(
  pg_catalog.has_function_privilege(
    'authenticated', 'public.read_dispatch_timekeeping()', 'execute')
  and not pg_catalog.has_function_privilege(
    'anon', 'public.read_dispatch_timekeeping()', 'execute')
  and not pg_catalog.has_function_privilege(
    'service_role', 'public.read_dispatch_timekeeping()', 'execute'),
  '03 - only authenticated API callers can execute the RPC'
);

insert into auth.users (id, email)
select pg_temp.fixture_id(number), (510000 + number)::text || '@example.invalid'
from pg_catalog.generate_series(1, 7) as fixtures(number);

insert into public.profiles (id, badge_number, first_name, last_name, role, is_active)
select pg_temp.fixture_id(number), badge_number, first_name, last_name,
  role::public.user_role, is_active
from (values
  (1, '510001', null, null, 'supervisor', true),
  (2, '510002', null, null, 'supervisor', false),
  (3, '510003', null, null, 'admin', true),
  (4, '051004', 'Alex', 'Example', 'agent', true),
  (5, '510005', null, null, 'agent', false),
  (7, '510007', 'Taylor', null, 'agent', true)
) as fixtures(number, badge_number, first_name, last_name, role, is_active);

set local role anon;
select pg_temp.set_subject(null);
select pg_temp.assert_dispatch_denied('04 - anonymous callers cannot read dispatch');

set local role service_role;
select pg_temp.assert_dispatch_denied('05 - service role has no RPC execution grant');

set local role authenticated;
select pg_temp.set_subject(null);
select pg_temp.assert_dispatch_denied('06 - a missing Auth subject cannot read dispatch');
select pg_temp.set_subject(pg_temp.fixture_id(6));
select pg_temp.assert_dispatch_denied('07 - a user without a profile cannot read dispatch');
select pg_temp.set_subject(pg_temp.fixture_id(4));
select pg_temp.assert_dispatch_denied('08 - an active agent cannot read dispatch');
select pg_temp.set_subject(pg_temp.fixture_id(2));
select pg_temp.assert_dispatch_denied('09 - an inactive supervisor cannot read dispatch');
select pg_temp.set_subject(pg_temp.fixture_id(3));
select pg_temp.assert_dispatch_denied('10 - an active admin has no supervisor RPC access');

select pg_temp.set_subject(pg_temp.fixture_id(1));
select pg_temp.assert_true(
  public.read_dispatch_timekeeping() -> 'sessions' = '[]'::jsonb,
  '11 - an active supervisor receives an empty JSON array on an empty table'
);

reset role;

insert into public.sites (id, name, address, latitude, longitude, is_active) values
  (pg_temp.fixture_id(101), 'Active site', 'Private fixture detail', 45.5, -73.6, true),
  (pg_temp.fixture_id(102), 'Deactivated site', 'Private fixture detail', 45.5, -73.6, false),
  (pg_temp.fixture_id(103), 'Unrelated inactive site', null, 45.5, -73.6, false);

-- Derive fixture instants from Toronto's calendar date, not the database time zone.
with local_day as (
  select (statement_timestamp() at time zone 'America/Toronto')::date as toronto_date
), bounds as (
  select toronto_date::timestamp at time zone 'America/Toronto' as start_at,
    (toronto_date + 1)::timestamp at time zone 'America/Toronto' as end_at
  from local_day
)
insert into public.work_sessions (
  id, agent_id, site_id, check_in_at, check_out_at,
  check_in_lat, check_in_lng, check_in_distance_m, check_in_within_radius,
  check_out_within_radius
)
select pg_temp.fixture_id(number), pg_temp.fixture_id(agent_number),
  pg_temp.fixture_id(site_number), check_in_at, check_out_at,
  45.5, -73.6, 151, check_in_within_radius, check_out_within_radius
from bounds
cross join lateral (values
  (301, 4, 102, start_at - interval '3 days', null::timestamptz, true, null::boolean),
  (302, 5, 102, start_at - interval '2 hours', start_at, false, false),
  (303, 4, 101, start_at, start_at + interval '1 hour', false, true),
  (304, 5, 101, start_at, start_at + interval '2 hours', true, true),
  (305, 4, 103, start_at - interval '2 hours', start_at - interval '1 second', true, false),
  (306, 4, 103, end_at, end_at + interval '1 hour', true, true),
  (307, 7, 101, start_at + interval '1 hour', null::timestamptz, null::boolean, null::boolean)
) as fixtures(number, agent_number, site_number, check_in_at, check_out_at,
  check_in_within_radius, check_out_within_radius);

set local role authenticated;
select pg_temp.set_subject(pg_temp.fixture_id(1));

do $$
declare
  result jsonb := public.read_dispatch_timekeeping();
  sessions jsonb := result -> 'sessions';
  anchor timestamptz := (result ->> 'server_now')::timestamptz;
  day_start timestamptz := (result ->> 'day_start_at')::timestamptz;
  day_end timestamptz := (result ->> 'day_end_at')::timestamptz;
  toronto_date date := (anchor at time zone 'America/Toronto')::date;
begin
  perform pg_temp.assert_true(
    (select count(*) = 4 from pg_catalog.jsonb_object_keys(result))
      and result ?& array['server_now', 'day_start_at', 'day_end_at', 'sessions']
      and anchor = statement_timestamp(),
    '12 - one timestamp anchors the response and the output envelope is restricted'
  );
  perform pg_temp.assert_true(
    day_start <= anchor and anchor < day_end
      and (day_start at time zone 'America/Toronto') = toronto_date::timestamp
      and (day_end at time zone 'America/Toronto') = (toronto_date + 1)::timestamp,
    '13 - both limits are Toronto local midnights regardless of session time zone'
  );
  perform pg_temp.assert_true(
    day_end - day_start in (interval '23 hours', interval '24 hours', interval '25 hours'),
    '14 - the local-day interval allows daylight-saving transitions'
  );
  perform pg_temp.assert_true(
    (select array_agg((entry ->> 'id')::uuid order by position)
      from pg_catalog.jsonb_array_elements(sessions) with ordinality as rows(entry, position))
      = array[pg_temp.fixture_id(307), pg_temp.fixture_id(304), pg_temp.fixture_id(303),
        pg_temp.fixture_id(302), pg_temp.fixture_id(301)],
    '15 - retains all open and overlapping rows, with stable newest-first order'
  );
  perform pg_temp.assert_true(
    (select bool_and(jsonb_typeof(entry) = 'object' and entry ?& array[
        'id', 'badge_number', 'first_name', 'last_name', 'site_name',
        'check_in_at', 'check_out_at', 'check_in_within_radius', 'check_out_within_radius'
      ] and (select count(*) = 9 from pg_catalog.jsonb_object_keys(entry)))
      from pg_catalog.jsonb_array_elements(sessions) as rows(entry)),
    '16 - rows expose only display fields and no coordinates or address'
  );
  perform pg_temp.assert_true(
    sessions -> 4 ->> 'site_name' = 'Deactivated site'
      and sessions -> 4 ->> 'badge_number' = '051004'
      and sessions -> 4 ->> 'first_name' = 'Alex'
      and sessions -> 4 ->> 'last_name' = 'Example'
      and sessions -> 4 -> 'check_out_at' = 'null'::jsonb,
    '17 - an older open session includes the inactive site label and exact agent badge'
  );
  perform pg_temp.assert_true(
    (sessions -> 3 ->> 'check_out_at')::timestamptz = day_start
      and sessions -> 3 ->> 'site_name' = 'Deactivated site'
      and sessions -> 3 -> 'first_name' = 'null'::jsonb
      and sessions -> 3 -> 'last_name' = 'null'::jsonb
      and sessions -> 3 -> 'check_in_within_radius' = 'false'::jsonb
      and sessions -> 3 -> 'check_out_within_radius' = 'false'::jsonb,
    '18 - exact-midnight checkout, missing names and flag values are preserved'
  );
  perform pg_temp.assert_true(
    (select count(*) = 0 from public.sites
      where id in (pg_temp.fixture_id(102), pg_temp.fixture_id(103))),
    '19 - dispatch access does not grant direct reads of inactive site rows'
  );
end;
$$;

reset role;
update public.profiles set is_active = false where id = pg_temp.fixture_id(1);
set local role authenticated;
select pg_temp.set_subject(pg_temp.fixture_id(1));
select pg_temp.assert_dispatch_denied('20 - removing active status immediately denies dispatch');

reset role;
select 'All 20 dispatch timekeeping access checks passed; rolling back fixtures.' as result;
rollback;
