-- v39: one row per call ring, written by the send-push edge function (applied 2026-12-16)
create table if not exists public.call_log (
  id bigint generated always as identity primary key,
  call_id text not null unique,
  caller uuid not null references public.profiles(id) on delete cascade,
  callee uuid not null references public.profiles(id) on delete cascade,
  kind text not null default 'audio',
  created_at timestamptz not null default now()
);
create index if not exists call_log_created_idx on public.call_log (created_at);
alter table public.call_log enable row level security;
create policy "admin read call_log" on public.call_log for select using (is_admin());
revoke all on public.call_log from anon, authenticated;
grant select on public.call_log to authenticated;
