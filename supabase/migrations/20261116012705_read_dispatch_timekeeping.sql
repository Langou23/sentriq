begin;

-- Give dispatch only its display fields, including labels for inactive sites.
-- Site table policies and underlying data privileges stay unchanged.
create function public.read_dispatch_timekeeping()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  anchor timestamptz := statement_timestamp();
  local_date date := (anchor at time zone 'America/Toronto')::date;
  day_start timestamptz := local_date::timestamp at time zone 'America/Toronto';
  day_end timestamptz := (local_date + 1)::timestamp at time zone 'America/Toronto';
  result jsonb;
begin
  if not exists (
    select 1 from public.profiles as viewer
    where viewer.id = (select auth.uid())
      and viewer.role = 'supervisor'::public.user_role
      and viewer.is_active
  ) then
    raise exception using
      errcode = '42501',
      message = 'Only active supervisors can read dispatch timekeeping.';
  end if;

  select jsonb_build_object(
    'server_now', anchor,
    'day_start_at', day_start,
    'day_end_at', day_end,
    'sessions', coalesce(jsonb_agg(jsonb_build_object(
      'id', session.id,
      'badge_number', agent.badge_number,
      'first_name', agent.first_name,
      'last_name', agent.last_name,
      'site_name', site.name,
      'check_in_at', session.check_in_at,
      'check_out_at', session.check_out_at,
      'check_in_within_radius', session.check_in_within_radius,
      'check_out_within_radius', session.check_out_within_radius
    ) order by session.check_in_at desc, session.id desc), '[]'::jsonb)
  ) into result
  from public.work_sessions as session
  join public.profiles as agent on agent.id = session.agent_id
  join public.sites as site on site.id = session.site_id
  where session.check_out_at is null
    or (session.check_in_at < day_end and session.check_out_at >= day_start);

  return result;
end;
$$;

alter function public.read_dispatch_timekeeping() owner to postgres;
revoke all on function public.read_dispatch_timekeeping()
  from public, anon, authenticated, service_role;
grant execute on function public.read_dispatch_timekeeping() to authenticated;

commit;
