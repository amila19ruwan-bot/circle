-- v45: caller songs. Admins add the songs; each person can only pick one of them, and 5 to 30 seconds of it
-- (profiles.settings.call_song = { id, from, len }).
create table if not exists public.call_songs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  url text not null check (url like 'https://%'),
  seconds numeric not null check (seconds >= 1 and seconds <= 900),
  peaks jsonb not null default '[]' check (jsonb_typeof(peaks) = 'array' and jsonb_array_length(peaks) <= 400),
  created_at timestamptz not null default now()
);
alter table public.call_songs enable row level security;
revoke all on public.call_songs from anon, authenticated;
grant select, insert, update, delete on public.call_songs to authenticated;
drop policy if exists "read call songs" on public.call_songs;
create policy "read call songs" on public.call_songs for select to authenticated using (true);
drop policy if exists "admins add call songs" on public.call_songs;
create policy "admins add call songs" on public.call_songs for insert to authenticated with check (public.is_admin());
drop policy if exists "admins change call songs" on public.call_songs;
create policy "admins change call songs" on public.call_songs for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admins delete call songs" on public.call_songs;
create policy "admins delete call songs" on public.call_songs for delete to authenticated using (public.is_admin());

-- a number out of the settings; anything that is not a plain number counts as d
create or replace function public._song_num(v jsonb, d numeric) returns numeric
language sql immutable set search_path = public as
$$ select case when jsonb_typeof(v) = 'number' then v::text::numeric else d end $$;

-- what people who call p_user hear: { url, from, len }; null = the normal tone.
-- Only songs on the admins' list count, and the part is always 5 to 30 seconds inside the song.
create or replace function public.caller_song(p_user uuid) returns jsonb
language sql stable security invoker set search_path = public as
$$
  select jsonb_build_object('url', x.url, 'len', x.len, 'from', least(greatest(x.f, 0), x.seconds - x.len))
  from (
    select s.url, s.seconds, public._song_num(p.settings->'call_song'->'from', 0) as f,
           least(greatest(public._song_num(p.settings->'call_song'->'len', 30), 5), 30, s.seconds) as len
    from public.profiles p join public.call_songs s on s.id::text = p.settings->'call_song'->>'id'
    where p.id = p_user
  ) x
$$;
revoke execute on function public.caller_song(uuid), public._song_num(jsonb, numeric) from public, anon;
grant execute on function public.caller_song(uuid), public._song_num(jsonb, numeric) to authenticated;
