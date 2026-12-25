-- v45: caller songs. Admins add the songs; each person can only pick one of them (profiles.settings.call_song.id).
create table if not exists public.call_songs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  url text not null check (url like 'https://%'),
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

-- the song that people who call p_user hear; null = the normal tone. Only songs on the admins' list count.
create or replace function public.caller_song(p_user uuid) returns text
language sql stable security invoker set search_path = public as
$$ select s.url from public.profiles p join public.call_songs s on s.id::text = p.settings->'call_song'->>'id' where p.id = p_user $$;
revoke execute on function public.caller_song(uuid) from public, anon;
grant execute on function public.caller_song(uuid) to authenticated;
