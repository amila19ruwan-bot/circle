-- v43: Live guests. People watching a live can ask to join; the host accepts up to 8 of them,
-- and their camera + mic appear in the live next to the host.
create table if not exists public.live_guests (
  live_id uuid not null references public.lives(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  state text not null default 'requested',   -- requested | accepted | joined | declined | cancelled | removed | left
  session_id text,
  tracks jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (live_id, user_id)
);
create index if not exists live_guests_live_idx on public.live_guests (live_id, state);
alter table public.live_guests enable row level security;
