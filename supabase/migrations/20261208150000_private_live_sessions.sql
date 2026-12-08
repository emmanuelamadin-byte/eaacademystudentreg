-- Allow 'private' invite-only live sessions (hidden from portal, no broadcast notifications).
alter table if exists public.live_sessions
  drop constraint if exists live_sessions_audience_type_check;

alter table if exists public.live_sessions
  add constraint live_sessions_audience_type_check
  check (audience_type in ('all', 'premium', 'free', 'track', 'private'));
