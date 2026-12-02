create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null,
  role text not null default 'funcionario'
    check (role in ('funcionario', 'rh', 'coordenador')),
  created_at timestamptz not null default now()
);

create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select role from public.profiles where id = auth.uid()
$$;

revoke all on function public.current_user_role() from public;
grant execute on function public.current_user_role() to authenticated;

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, full_name)
  values (
    new.id,
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'Usuário'
    )
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.create_profile_for_new_user();

create table public.workday_reports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  employee_name text not null,
  work_date date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, work_date)
);

create table public.work_entries (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.workday_reports (id) on delete cascade,
  minutes integer not null check (minutes > 0),
  description text not null,
  jira_issue_key text,
  created_at timestamptz not null default now()
);

create table public.jira_settings (
  id integer primary key check (id = 1),
  jira_url text not null,
  jira_email text not null,
  jira_token text not null,
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.workday_reports enable row level security;
alter table public.work_entries enable row level security;
alter table public.jira_settings enable row level security;

grant select on public.profiles to authenticated;
grant update (full_name) on public.profiles to authenticated;
grant select, insert, update, delete on public.workday_reports to authenticated;
grant select, insert, update, delete on public.work_entries to authenticated;
revoke all on public.jira_settings from public, anon, authenticated;
grant all on public.jira_settings to service_role;

create policy "Users read own profile and staff read all profiles"
  on public.profiles for select to authenticated
  using (id = auth.uid() or public.current_user_role() in ('rh', 'coordenador'));

create policy "Users update only their own profile"
  on public.profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

create policy "Users read own reports and staff read all reports"
  on public.workday_reports for select to authenticated
  using (owner_id = auth.uid() or public.current_user_role() in ('rh', 'coordenador'));

create policy "Users create reports for themselves"
  on public.workday_reports for insert to authenticated
  with check (owner_id = auth.uid());

create policy "Owners and staff update reports"
  on public.workday_reports for update to authenticated
  using (owner_id = auth.uid() or public.current_user_role() in ('rh', 'coordenador'))
  with check (owner_id = auth.uid() or public.current_user_role() in ('rh', 'coordenador'));

create policy "Owners and staff delete reports"
  on public.workday_reports for delete to authenticated
  using (owner_id = auth.uid() or public.current_user_role() in ('rh', 'coordenador'));

create policy "Users read entries for visible reports"
  on public.work_entries for select to authenticated
  using (
    exists (
      select 1 from public.workday_reports report
      where report.id = report_id
        and (report.owner_id = auth.uid()
          or public.current_user_role() in ('rh', 'coordenador'))
    )
  );

create policy "Users create entries for owned reports"
  on public.work_entries for insert to authenticated
  with check (
    exists (
      select 1 from public.workday_reports report
      where report.id = report_id
        and (report.owner_id = auth.uid()
          or public.current_user_role() in ('rh', 'coordenador'))
    )
  );

create policy "Owners and staff update entries"
  on public.work_entries for update to authenticated
  using (
    exists (
      select 1 from public.workday_reports report
      where report.id = report_id
        and (report.owner_id = auth.uid()
          or public.current_user_role() in ('rh', 'coordenador'))
    )
  )
  with check (
    exists (
      select 1 from public.workday_reports report
      where report.id = report_id
        and (report.owner_id = auth.uid()
          or public.current_user_role() in ('rh', 'coordenador'))
    )
  );

create policy "Owners and staff delete entries"
  on public.work_entries for delete to authenticated
  using (
    exists (
      select 1 from public.workday_reports report
      where report.id = report_id
        and (report.owner_id = auth.uid()
          or public.current_user_role() in ('rh', 'coordenador'))
    )
  );

create or replace function public.save_daily_report(
  p_work_date date,
  p_entries jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_report_id uuid;
  v_entry jsonb;
  v_employee_name text;
begin
  if auth.uid() is null then
    raise exception 'Autenticação necessária.';
  end if;

  if p_entries is null
    or jsonb_typeof(p_entries) is distinct from 'array'
    or jsonb_array_length(p_entries) = 0 then
    raise exception 'Informe ao menos um lançamento.';
  end if;

  select full_name into v_employee_name
  from public.profiles
  where id = auth.uid();

  if v_employee_name is null then
    raise exception 'Perfil do usuário não encontrado.';
  end if;

  insert into public.workday_reports (owner_id, employee_name, work_date)
  values (auth.uid(), v_employee_name, p_work_date)
  on conflict (owner_id, work_date)
  do update set
    employee_name = excluded.employee_name,
    updated_at = now()
  returning id into v_report_id;

  for v_entry in select value from jsonb_array_elements(p_entries)
  loop
    insert into public.work_entries (report_id, minutes, description, jira_issue_key)
    values (
      v_report_id,
      (v_entry ->> 'minutes')::integer,
      coalesce(v_entry ->> 'description', ''),
      nullif(v_entry ->> 'jira_issue_key', '')
    );
  end loop;

  return v_report_id;
end;
$$;

revoke all on function public.save_daily_report(date, jsonb) from public;
grant execute on function public.save_daily_report(date, jsonb) to authenticated;
