-- v38: (applied on the Supabase project 2026-12-16)
-- 1) Users can no longer edit verification / ban columns on their own profile.
--    The app only writes the columns granted below; admin functions are SECURITY DEFINER and are not affected.
revoke insert, update on public.profiles from authenticated;
grant insert (id, name) on public.profiles to authenticated;
grant update (name, bio, avatar_url, cover_url, location, work, education, website, settings, last_seen) on public.profiles to authenticated;

-- 2) Blocked people's reels and reel comments are hidden, same as posts and comments.
create policy "hide blocked reels" on public.reels as restrictive for select
  using (not blocked_between(auth.uid(), user_id));
create policy "hide blocked reel comments" on public.reel_comments as restrictive for select
  using (not blocked_between(auth.uid(), user_id));
