-- Native in-platform LiveKit streaming support for live_sessions.
-- Extends live_sessions with room metadata, live lifecycle status,
-- email notification audience selection, and one-time go-live notification tracking.

alter table if exists public.live_sessions
  add column if not exists room_name text,
  add column if not exists status text not null default 'scheduled',
  add column if not exists audience_type text not null default 'all',
  add column if not exists notify_push boolean not null default true,
  add column if not exists notify_whatsapp boolean not null default false,
  add column if not exists live_started_at timestamptz,
  add column if not exists ended_at timestamptz,
  add column if not exists live_notified_at timestamptz;

-- Ensure valid status values
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'live_sessions_status_check'
  ) then
    alter table public.live_sessions
      add constraint live_sessions_status_check
      check (status in ('scheduled', 'live', 'ended'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'live_sessions_audience_type_check'
  ) then
    alter table public.live_sessions
      add constraint live_sessions_audience_type_check
      check (audience_type in ('all', 'premium', 'free', 'track', 'private'));
  end if;
end $$;

-- Backfill room_name for existing sessions so every session can open natively
update public.live_sessions
set room_name = 'ea-live-' || id::text
where room_name is null;

create index if not exists idx_live_sessions_status
  on public.live_sessions (status);

create unique index if not exists idx_live_sessions_room_name
  on public.live_sessions (room_name)
  where room_name is not null;

-- Attendance tracking for live classes (automatically logs student join/leave & duration)
create table if not exists public.live_session_attendance (
  id uuid primary key default gen_random_uuid(),
  session_id text not null,
  user_id uuid not null,
  user_name text not null,
  user_email text,
  role text not null default 'Student',
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  left_at timestamptz,
  duration_seconds integer not null default 0,
  unique (session_id, user_id)
);

create index if not exists idx_live_session_attendance_session
  on public.live_session_attendance (session_id, joined_at desc);

alter table public.live_session_attendance enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'live_session_attendance'
      and policyname = 'Users can view own live attendance'
  ) then
    create policy "Users can view own live attendance"
      on public.live_session_attendance
      for select
      using (auth.uid() = user_id);
  end if;
end $$;
