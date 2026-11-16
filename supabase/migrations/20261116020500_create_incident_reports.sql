begin;

create type public.incident_category as enum (
  'intrusion', 'vol', 'agression', 'incident_medical', 'dommage_materiel',
  'suspicion', 'autre'
);
create type public.incident_severity as enum ('mineur', 'modere', 'majeur', 'critique');
create type public.incident_status as enum ('ouvert', 'en_cours', 'resolu', 'ferme');

create table public.incident_reports (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null default auth.uid() references public.profiles (id),
  site_id uuid not null references public.sites (id),
  work_session_id uuid references public.work_sessions (id),
  title text not null,
  description text not null,
  category public.incident_category not null,
  severity public.incident_severity not null,
  status public.incident_status not null default 'ouvert',
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Validate the full key before casting; malformed client keys must never raise a cast error.
create function public.incident_photo_report_id(object_name text)
returns uuid
language sql
immutable strict
security invoker
set search_path = ''
as $$
  select case
    when object_name collate "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9][A-Za-z0-9._-]{0,199}$'
    then split_part(object_name, '/', 1)::uuid
  end;
$$;

create table public.incident_photos (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.incident_reports (id) on delete cascade,
  storage_path text not null unique,
  uploaded_by uuid not null default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now(),
  constraint incident_photos_path_matches_report check (
    public.incident_photo_report_id(storage_path) is not distinct from report_id
  )
);

create index incident_reports_agent_occurred_at_idx
  on public.incident_reports (agent_id, occurred_at desc);
create index incident_reports_site_id_idx on public.incident_reports (site_id);
create index incident_reports_work_session_id_idx on public.incident_reports (work_session_id)
  where work_session_id is not null;
create index incident_photos_report_id_idx on public.incident_photos (report_id);
create index incident_photos_uploaded_by_idx on public.incident_photos (uploaded_by);

-- The caller cannot supply a link. The current open session is optional and must
-- belong to the author and the selected site at submission time.
create function public.attach_incident_work_session()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user = 'authenticated' then
    new.work_session_id := (
      select session.id
      from public.work_sessions as session
      where session.agent_id = (select auth.uid())
        and session.site_id = new.site_id
        and session.check_out_at is null
    );
  end if;
  return new;
end;
$$;

create trigger incident_reports_attach_work_session
before insert on public.incident_reports
for each row execute function public.attach_incident_work_session();

create trigger incident_reports_set_updated_at
before update on public.incident_reports
for each row execute function public.set_timekeeping_updated_at();

alter table public.incident_reports enable row level security;
alter table public.incident_photos enable row level security;

revoke all on function public.incident_photo_report_id(text),
  public.attach_incident_work_session() from public, anon, authenticated, service_role;
grant execute on function public.incident_photo_report_id(text) to authenticated;

revoke all on table public.incident_reports, public.incident_photos
  from public, anon, authenticated, service_role;
grant select on table public.incident_reports, public.incident_photos to authenticated;
grant insert (site_id, title, description, category, severity, occurred_at),
  update (status) on table public.incident_reports to authenticated;
grant insert (report_id, storage_path) on table public.incident_photos to authenticated;

create policy incident_reports_select_author_or_staff
on public.incident_reports for select to authenticated
using (
  exists (
    select 1 from public.profiles as viewer
    where viewer.id = (select auth.uid()) and viewer.is_active
      and (viewer.role in ('supervisor', 'admin')
        or (viewer.role = 'agent' and viewer.id = incident_reports.agent_id))
  )
);

create policy incident_reports_insert_own_assigned
on public.incident_reports for insert to authenticated
with check (
  agent_id = (select auth.uid()) and status = 'ouvert'
  and exists (
    select 1 from public.profiles as viewer
    where viewer.id = (select auth.uid()) and viewer.is_active and viewer.role = 'agent'
  )
  and exists (
    select 1 from public.assignments as assignment
    join public.sites as site on site.id = assignment.site_id
    where assignment.agent_id = (select auth.uid())
      and assignment.site_id = incident_reports.site_id
      and assignment.is_active and site.is_active
  )
);

create policy incident_reports_update_status_staff
on public.incident_reports for update to authenticated
using (
  exists (
    select 1 from public.profiles as viewer
    where viewer.id = (select auth.uid()) and viewer.is_active
      and viewer.role in ('supervisor', 'admin')
  )
)
with check (
  exists (
    select 1 from public.profiles as viewer
    where viewer.id = (select auth.uid()) and viewer.is_active
      and viewer.role in ('supervisor', 'admin')
  )
);

create policy incident_photos_select_visible_report
on public.incident_photos for select to authenticated
using (
  exists (select 1 from public.incident_reports as report where report.id = incident_photos.report_id)
);

create policy incident_photos_insert_own_uploaded_object
on public.incident_photos for insert to authenticated
with check (
  uploaded_by = (select auth.uid())
  and (select public.current_user_role()) = 'agent'
  and public.incident_photo_report_id(storage_path) = report_id
  and exists (
    select 1 from public.incident_reports as report
    where report.id = incident_photos.report_id and report.agent_id = (select auth.uid())
  )
  and exists (
    select 1 from storage.objects as object
    where object.bucket_id = 'incident-photos' and object.name = incident_photos.storage_path
  )
);

-- Fail on a conflicting bucket instead of silently accepting a public bucket.
insert into storage.buckets (id, name, public)
values ('incident-photos', 'incident-photos', false);

-- Supabase manages storage.objects and its grants. Restrictive policies keep a
-- permissive policy for another bucket from opening access to incident photos.
create policy incident_objects_allow_authenticated_read
on storage.objects for select to authenticated
using (bucket_id = 'incident-photos');

create policy incident_objects_read_visible_report
on storage.objects as restrictive for select to authenticated
using (
  bucket_id <> 'incident-photos'
  or exists (
    select 1 from public.incident_reports as report
    where report.id = public.incident_photo_report_id(storage.objects.name)
  )
);

create policy incident_objects_allow_authenticated_upload
on storage.objects for insert to authenticated
with check (bucket_id = 'incident-photos');

create policy incident_objects_upload_own_report
on storage.objects as restrictive for insert to authenticated
with check (
  bucket_id <> 'incident-photos'
  or (
    (select public.current_user_role()) = 'agent'
    and exists (
      select 1 from public.incident_reports as report
      where report.id = public.incident_photo_report_id(storage.objects.name)
        and report.agent_id = (select auth.uid())
    )
  )
);

create policy incident_objects_deny_anonymous
on storage.objects as restrictive for all to anon
using (bucket_id <> 'incident-photos')
with check (bucket_id <> 'incident-photos');

create policy incident_objects_deny_client_update
on storage.objects as restrictive for update to authenticated
using (bucket_id <> 'incident-photos')
with check (bucket_id <> 'incident-photos');

create policy incident_objects_deny_client_delete
on storage.objects as restrictive for delete to authenticated
using (bucket_id <> 'incident-photos');

commit;
