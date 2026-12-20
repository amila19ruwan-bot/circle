-- v42: Circle Live (one person shows their camera, friends watch, comment and send hearts)
-- The "live" Edge Function does all the work with the service key; phones only read through it.

create table if not exists public.lives (
  id uuid primary key default gen_random_uuid(),
  host uuid not null references auth.users(id) on delete cascade,
  title text not null default '',
  session_id text,
  tracks jsonb not null default '[]'::jsonb,
  started_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),   -- the host's phone checks in every few seconds
  ended_at timestamptz,
  peak int not null default 0,
  hearts int not null default 0,
  notified boolean not null default false
);
create index if not exists lives_live_idx on public.lives (host) where ended_at is null;

create table if not exists public.live_viewers (
  live_id uuid not null references public.lives(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id text,
  joined_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (live_id, user_id)
);

create table if not exists public.live_comments (
  id bigint generated always as identity primary key,
  live_id uuid not null references public.lives(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null default 'comment',  -- comment | join | heart
  body text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists live_comments_live_idx on public.live_comments (live_id, id);

-- nobody reads or writes these tables directly from the app: only the Edge Function (service key)
alter table public.lives enable row level security;
alter table public.live_viewers enable row level security;
alter table public.live_comments enable row level security;

-- hearts are added in one step, so many people tapping at once never lose a heart
create or replace function public.live_add_hearts(lid uuid, n int)
returns void language sql security definer set search_path = public as $$
  update public.lives set hearts = hearts + greatest(1, least(n, 10)) where id = lid;
$$;
revoke all on function public.live_add_hearts(uuid, int) from public, anon, authenticated;
