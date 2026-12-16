-- Blocked People list: profiles of users you blocked are hidden by the
-- "hide blocked profiles" RLS policy, so the list came back empty.
-- This returns only the profiles of people the caller has blocked.
create or replace function public.my_blocked_profiles()
returns table (id uuid, name text, avatar_url text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.name, p.avatar_url
  from public.blocks b
  join public.profiles p on p.id = b.blocked
  where b.blocker = auth.uid();
$$;

revoke execute on function public.my_blocked_profiles() from public, anon;
grant execute on function public.my_blocked_profiles() to authenticated;
