create table if not exists public.yadino_enrollment_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  code_prefix text not null check (char_length(code_prefix) between 4 and 24),
  intended_name text not null check (char_length(btrim(intended_name)) between 2 and 180),
  normalized_name text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references public.yadino_student_accounts(id),
  revoked_at timestamptz,
  check (expires_at > created_at),
  check ((used_at is null and used_by is null) or (used_at is not null and used_by is not null))
);
create index if not exists yadino_enrollment_codes_pending_idx
  on public.yadino_enrollment_codes (expires_at)
  where used_at is null and revoked_at is null;
alter table public.yadino_enrollment_codes enable row level security;
revoke all on table public.yadino_enrollment_codes from public, anon, authenticated;
grant all on table public.yadino_enrollment_codes to service_role;

create or replace function public.yadino_register_student_with_enrollment_code(
  p_code_hash text, p_full_name text, p_normalized_name text, p_password_salt text, p_password_hash text
) returns jsonb
language plpgsql security definer set search_path = public, extensions
as $function$
declare
  v_code public.yadino_enrollment_codes%rowtype;
  v_name text;
  v_normalized text;
  v_account public.yadino_student_accounts%rowtype;
  v_participant_id uuid;
  v_existing_account uuid;
begin
  v_name := btrim(regexp_replace(coalesce(p_full_name,''), '[[:space:]]+', ' ', 'g'));
  v_normalized := lower(normalize(v_name, NFKC));
  if p_code_hash !~ '^[0-9a-f]{64}$' or length(v_name) not between 2 and 180
     or p_normalized_name is distinct from v_normalized
     or coalesce(p_password_salt,'') = '' or length(coalesce(p_password_hash,'')) < 20 then
    raise exception 'INVALID_INPUT' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_normalized, 0));
  select * into v_code from public.yadino_enrollment_codes
  where code_hash = p_code_hash and normalized_name = v_normalized
    and used_at is null and revoked_at is null and expires_at > now() for update;
  if not found then raise exception 'INVALID_ENROLLMENT_CODE' using errcode='P0001'; end if;
  if exists (select 1 from public.yadino_student_accounts where normalized_name = v_normalized) then
    raise exception 'ACCOUNT_ALREADY_EXISTS' using errcode='23505';
  end if;
  select id, account_id into v_participant_id, v_existing_account
  from public.yadino_participants where normalized_name = v_normalized for update;
  if found and v_existing_account is not null then raise exception 'NAME_ALREADY_LINKED' using errcode='P0001'; end if;
  insert into public.yadino_student_accounts(full_name, normalized_name, password_salt, password_hash)
  values (v_name, v_normalized, p_password_salt, p_password_hash) returning * into v_account;
  if v_participant_id is null then
    insert into public.yadino_participants(full_name, normalized_name, account_id)
    values (v_name, v_normalized, v_account.id);
  else
    update public.yadino_participants set account_id = v_account.id, full_name = v_name where id = v_participant_id;
  end if;
  update public.yadino_enrollment_codes set used_at = now(), used_by = v_account.id where id = v_code.id;
  return jsonb_build_object('id', v_account.id, 'student_code', v_account.student_code, 'full_name', v_account.full_name);
end
$function$;
revoke all on function public.yadino_register_student_with_enrollment_code(text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.yadino_register_student_with_enrollment_code(text,text,text,text,text) to service_role;