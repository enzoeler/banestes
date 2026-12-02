create table if not exists public.role_invites (
  code text primary key,
  role text not null check (role in ('rh', 'coordenador')),
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz
);

alter table public.role_invites enable row level security;
revoke all on table public.role_invites from public, anon, authenticated;

create or replace function public.create_role_invite(p_role text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text;
begin
  if auth.uid() is null or public.current_user_role() is distinct from 'coordenador' then
    raise exception 'Somente coordenadores podem criar convites.';
  end if;

  if p_role is null or p_role not in ('rh', 'coordenador') then
    raise exception 'Cargo de convite inválido.';
  end if;

  v_code := upper(replace(gen_random_uuid()::text, '-', ''));

  insert into public.role_invites (code, role, created_by)
  values (v_code, p_role, auth.uid());

  return v_code;
end;
$$;

revoke all on function public.create_role_invite(text) from public, anon;
grant execute on function public.create_role_invite(text) to authenticated;

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_requested_role text := coalesce(new.raw_user_meta_data ->> 'requested_role', 'funcionario');
  v_invite_code text := nullif(trim(new.raw_user_meta_data ->> 'role_invite_code'), '');
  v_role text := 'funcionario';
  v_full_name text;
begin
  if new.email like '%@users.banestes.invalid' and new.email_confirmed_at is null then
    raise exception 'Desative a confirmação por e-mail no Supabase antes de cadastrar usuários sem e-mail.';
  end if;

  if v_requested_role not in ('funcionario', 'rh', 'coordenador') then
    raise exception 'Cargo inválido.';
  end if;

  if v_requested_role in ('rh', 'coordenador') then
    update public.role_invites
    set used_at = now()
    where code = v_invite_code
      and role = v_requested_role
      and used_at is null
      and expires_at > now()
    returning role into v_role;

    if v_role is null then
      raise exception 'Convite inválido, expirado ou já utilizado.';
    end if;
  end if;

  v_full_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'Usuário'
  );

  insert into public.profiles (id, full_name, role)
  values (new.id, v_full_name, v_role);

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.create_profile_for_new_user();
