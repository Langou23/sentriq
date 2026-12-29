begin;

create index incident_reports_occurred_id_idx
  on public.incident_reports (occurred_at desc, id desc);
create index incident_reports_status_occurred_id_idx
  on public.incident_reports (status, occurred_at desc, id desc);

-- Column grants and RLS still own authorization; every client update must also
-- respect the lifecycle, including writes made directly through the REST API.
create function public.enforce_incident_status_progression()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user = 'authenticated' and new.status is distinct from old.status then
    if not (
      (old.status = 'ouvert' and new.status = 'en_cours')
      or (old.status = 'en_cours' and new.status = 'resolu')
      or (old.status = 'resolu' and new.status = 'ferme')
    ) then
      raise exception using errcode = '23514',
        message = 'Incident status must advance by exactly one step.';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_incident_status_progression()
  from public, anon, authenticated, service_role;

create trigger incident_reports_enforce_status_progression
before update of status on public.incident_reports
for each row execute function public.enforce_incident_status_progression();

-- Historical labels are returned deliberately, without granting site-table
-- access or exposing Storage object paths and work-session GPS observations.
create function public.read_staff_incident_reports(
  status_filter public.incident_status default null,
  before_occurred_at timestamptz default null,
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
    where viewer.id = (select auth.uid()) and viewer.is_active
      and viewer.role in ('supervisor', 'admin')
  ) then
    raise exception using errcode = '42501',
      message = 'Only active supervisors and administrators can read incident follow-up.';
  end if;
  if (before_occurred_at is null) <> (before_id is null) then
    raise exception using errcode = '22023', message = 'A complete pagination cursor is required.';
  end if;

  with candidates as materialized (
    select report.*
    from public.incident_reports as report
    where (status_filter is null or report.status = status_filter)
      and (before_occurred_at is null or (report.occurred_at, report.id) < (before_occurred_at, before_id))
    order by report.occurred_at desc, report.id desc
    limit 21
  ), page as (
    select * from candidates order by occurred_at desc, id desc limit 20
  )
  select jsonb_build_object(
    'has_more', (select count(*) > 20 from candidates),
    'reports', coalesce(jsonb_agg(jsonb_build_object(
      'id', page.id, 'title', page.title, 'category', page.category,
      'severity', page.severity, 'status', page.status,
      'occurred_at', page.occurred_at, 'created_at', page.created_at,
      'agent', jsonb_build_object(
        'id', author.id, 'badge_number', author.badge_number,
        'first_name', author.first_name, 'last_name', author.last_name
      ),
      'site', jsonb_build_object('id', site.id, 'name', site.name),
      'work_session', case when session.id is null then null else jsonb_build_object(
        'id', session.id, 'check_in_at', session.check_in_at, 'check_out_at', session.check_out_at
      ) end,
      'photo_count', (select count(*) from public.incident_photos as photo where photo.report_id = page.id)
    ) order by page.occurred_at desc, page.id desc), '[]'::jsonb)
  ) into result
  from page
  join public.profiles as author on author.id = page.agent_id
  join public.sites as site on site.id = page.site_id
  left join public.work_sessions as session
    on session.id = page.work_session_id and session.agent_id = page.agent_id and session.site_id = page.site_id;
  return result;
end;
$$;

create function public.read_staff_incident_report(report_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  report_data jsonb;
begin
  if not exists (
    select 1 from public.profiles as viewer
    where viewer.id = (select auth.uid()) and viewer.is_active
      and viewer.role in ('supervisor', 'admin')
  ) then
    raise exception using errcode = '42501',
      message = 'Only active supervisors and administrators can read incident follow-up.';
  end if;

  select jsonb_build_object(
    'id', report.id, 'title', report.title, 'description', report.description,
    'category', report.category, 'severity', report.severity, 'status', report.status,
    'occurred_at', report.occurred_at, 'created_at', report.created_at, 'updated_at', report.updated_at,
    'agent', jsonb_build_object(
      'id', author.id, 'badge_number', author.badge_number,
      'first_name', author.first_name, 'last_name', author.last_name
    ),
    'site', jsonb_build_object('id', site.id, 'name', site.name, 'address', site.address),
    'work_session', case when session.id is null then null else jsonb_build_object(
      'id', session.id, 'check_in_at', session.check_in_at, 'check_out_at', session.check_out_at
    ) end,
    'photo_count', (select count(*) from public.incident_photos as photo where photo.report_id = report.id),
    'photos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', photo.id, 'created_at', photo.created_at,
        'uploaded_by', jsonb_build_object(
          'id', uploader.id, 'badge_number', uploader.badge_number,
          'first_name', uploader.first_name, 'last_name', uploader.last_name
        )
      ) order by photo.created_at, photo.id)
      from public.incident_photos as photo
      join public.profiles as uploader on uploader.id = photo.uploaded_by
      where photo.report_id = report.id
    ), '[]'::jsonb)
  ) into report_data
  from public.incident_reports as report
  join public.profiles as author on author.id = report.agent_id
  join public.sites as site on site.id = report.site_id
  left join public.work_sessions as session
    on session.id = report.work_session_id and session.agent_id = report.agent_id and session.site_id = report.site_id
  where report.id = $1;
  return jsonb_build_object('report', report_data);
end;
$$;

alter function public.read_staff_incident_reports(public.incident_status, timestamptz, uuid) owner to postgres;
alter function public.read_staff_incident_report(uuid) owner to postgres;
revoke all on function public.read_staff_incident_reports(public.incident_status, timestamptz, uuid),
  public.read_staff_incident_report(uuid) from public, anon, authenticated, service_role;
grant execute on function public.read_staff_incident_reports(public.incident_status, timestamptz, uuid),
  public.read_staff_incident_report(uuid) to authenticated;

commit;
