-- YADINO: student identity foundation (DRAFT ONLY)
-- Target: kolrikwujrytifwyfbje
-- This file has NOT been executed. Review with the complete RPC/Edge Function
-- rewrite before applying. It does not delete or truncate existing records.
--
-- Student access model:
--   1) Student enters full name + one-time exam access code.
--   2) Server verifies the code and creates one exam_participant row.
--   3) Server generates a cryptographically random session token; only SHA-256
--      hash is stored in participant_sessions.
--   4) Every student operation is handled by Edge Functions using service role;
--      no direct anon/authenticated table access is granted.

begin;

create table if not exists public.exam_participants (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  access_code_id uuid not null unique
    references public.exam_access_codes(id) on delete restrict,
  full_name text not null
    check (char_length(btrim(full_name)) between 2 and 160),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);

create table if not exists public.participant_sessions (
  id uuid primary key default gen_random_uuid(),
  participant_id uuid not null
    references public.exam_participants(id) on delete cascade,
  token_hash text not null unique
    check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at > created_at)
);

alter table public.attempts
  add column if not exists participant_id uuid
  references public.exam_participants(id) on delete restrict;

alter table public.attempts
  alter column user_id drop not null;

alter table public.certificates
  add column if not exists participant_id uuid
  references public.exam_participants(id) on delete restrict;

alter table public.certificates
  alter column user_id drop not null;

-- Fields required by the admin exam editor and student exam timer.
alter table public.exams
  add column if not exists course_name text,
  add column if not exists duration_minutes integer not null default 30,
  add column if not exists archived_at timestamptz;

alter table public.exams
  add constraint exams_duration_minutes_range
  check (duration_minutes between 1 and 600) not valid;

create index if not exists exam_participants_exam_id_idx
  on public.exam_participants(exam_id);

create index if not exists attempts_participant_exam_idx
  on public.attempts(participant_id, exam_id, started_at desc);

create index if not exists certificates_participant_idx
  on public.certificates(participant_id);

create index if not exists participant_sessions_active_idx
  on public.participant_sessions(participant_id, expires_at)
  where revoked_at is null;

alter table public.exam_participants enable row level security;
alter table public.participant_sessions enable row level security;

-- Student and browser clients must never read these tables directly.
-- Edge Functions authenticate the participant token and use server credentials.
revoke all on table public.exam_participants from public, anon, authenticated;
revoke all on table public.participant_sessions from public, anon, authenticated;

commit;

-- REQUIRED BEFORE APPLYING THIS DRAFT:
-- A) Rewrite verify_and_consume_access_code so it creates/reuses an
--    exam_participants row and issues a hashed session token.
-- B) Rewrite attempt creation/submission and certificate issuance to use
--    participant_id; never accept participant_id or score as trusted client input.
-- C) Audit every SECURITY DEFINER function and revoke PUBLIC execution where
--    appropriate; run Supabase Security Advisors after applying.
-- D) Add admin Edge Function actions for exam CRUD, question CRUD, code creation,
--    result listing, certificate issue/revoke. Do not expose correct_option to
--    student-facing responses.
-- E) Review existing FK constraints and all function dependencies before applying.
