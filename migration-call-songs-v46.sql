-- v46: admins can edit a song (name, part, file), and people can also use a song of their own.
-- The usable part of a stored file is base .. base + seconds; total = the length of the file.
alter table public.call_songs add column if not exists base numeric not null default 0 check (base >= 0);
alter table public.call_songs add column if not exists total numeric;
update public.call_songs set total = seconds where total is null;

-- what people who call p_user hear: { url, from, len }; null = the normal tone.
-- Either a song on the admins' list (5 to 30 seconds inside its part), or the person's own file:
-- only the file in their own folder of Circle's storage counts, so nobody can point callers at another address.
create or replace function public.caller_song(p_user uuid) returns jsonb
language sql stable security invoker set search_path = public as
$$
  with me as (select p.id, p.settings->'call_song' as c from public.profiles p where p.id = p_user),
  listed as (
    select s.url, s.base, s.seconds, public._song_num(me.c->'from', 0) as f,
           least(greatest(public._song_num(me.c->'len', 30), 5), 30, s.seconds) as len
    from me join public.call_songs s on s.id::text = me.c->>'id'
  )
  select jsonb_build_object('url', url, 'len', len, 'from', base + least(greatest(f, 0), seconds - len)) from listed
  union all
  select jsonb_build_object('url', me.c->>'url', 'len', least(greatest(public._song_num(me.c->'len', 30), 1), 30), 'from', 0)
  from me
  where me.c->>'own' = 'true'
    and me.c->>'url' ~ ('^https://(pub-2e5355e9fd2148d59af53d5bfd029d32\.r2\.dev|ggdhjgolamlkcubqvwrw\.supabase\.co/storage/v1/object/public/post-images)/' || me.id::text || '/my-song\.wav\?v=[0-9]+$')
  limit 1
$$;
revoke execute on function public.caller_song(uuid) from public, anon;
grant execute on function public.caller_song(uuid) to authenticated;
