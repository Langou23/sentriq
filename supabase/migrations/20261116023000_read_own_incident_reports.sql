begin;

create index incident_reports_agent_created_id_idx
  on public.incident_reports (agent_id, created_at desc, id desc);

-- Return only the caller's report display data, including historical site labels.
-- This does not widen site-table access or return private object keys.
create function public.read_own_incident_reports(
  before_created_at timestamptz default null,
  before_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not exists (
    select 1 from public.profiles as viewer
    where viewer.id = (select auth.uid())
      and viewer.role = 'agent'::public.user_role and viewer.is_active
  ) then
    raise exception using errcode = '42501', message = 'Only active agents can read their incident reports.';
  end if;
  if (before_created_at is null) <> (before_id is null) then
    raise exception using errcode = '22023', message = 'A complete pagination cursor is required.';
  end if;

  with candidates as materialized (
    select report.*, site.name as site_name
    from public.incident_reports as report
    join public.sites as site on site.id = report.site_id
    where report.agent_id = (select auth.uid())
      and (before_created_at is null or (report.created_at, report.id) < (before_created_at, before_id))
    order by report.created_at desc, report.id desc
    limit 21
  ), page as (
    select * from candidates order by created_at desc, id desc limit 20
  )
  select jsonb_build_object(
    'has_more', (select count(*) > 20 from candidates),
    'reports', coalesce(jsonb_agg(jsonb_build_object(
      'id', page.id, 'title', page.title, 'description', page.description,
      'site_name', page.site_name, 'category', page.category,
      'severity', page.severity, 'status', page.status,
      'occurred_at', page.occurred_at, 'created_at', page.created_at,
      'photos', coalesce((
        select jsonb_agg(jsonb_build_object('id', photo.id) order by photo.created_at, photo.id)
        from public.incident_photos as photo where photo.report_id = page.id
      ), '[]'::jsonb)
    ) order by page.created_at desc, page.id desc), '[]'::jsonb)
  ) into result from page;
  return result;
end;
$$;

alter function public.read_own_incident_reports(timestamptz, uuid) owner to postgres;
revoke all on function public.read_own_incident_reports(timestamptz, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.read_own_incident_reports(timestamptz, uuid) to authenticated;

commit;
