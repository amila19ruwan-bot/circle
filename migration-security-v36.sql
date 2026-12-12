-- v36 security hardening (already applied to the Supabase project).
-- Supabase advisor flagged SECURITY DEFINER functions callable by anonymous visitors.
-- Each admin_* function still checks the caller's admin role itself; this only stops signed-out
-- visitors from calling them at all.

-- Internal helpers: never callable through the REST API
revoke execute on function public._log(uuid, text, text, jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public._need(text[]) from public, anon, authenticated;
revoke execute on function public._trash_and_delete(text, text, text) from public, anon, authenticated;
revoke execute on function public.call_cancels_tidy() from public, anon, authenticated;

-- Signed-in users only (anon inherits EXECUTE through PUBLIC, so revoke from PUBLIC too)
revoke execute on function public.admin_dashboard() from public, anon;
revoke execute on function public.admin_delete_content(text, text, text) from public, anon;
revoke execute on function public.admin_delete_many(text, text[], text) from public, anon;
revoke execute on function public.admin_delete_user(uuid, text) from public, anon;
revoke execute on function public.admin_delete_user_posts(uuid, text) from public, anon;
revoke execute on function public.admin_edit_profile(uuid, text, text, text, boolean, text) from public, anon;
revoke execute on function public.admin_handle_report(bigint, text, text, boolean) from public, anon;
revoke execute on function public.admin_hide(text, text, boolean, text) from public, anon;
revoke execute on function public.admin_notify(uuid, text, text) from public, anon;
revoke execute on function public.admin_restore(bigint) from public, anon;
revoke execute on function public.admin_role() from public, anon;
revoke execute on function public.admin_set_avatar(uuid, text, text) from public, anon;
revoke execute on function public.admin_set_status(uuid, text, integer, text) from public, anon;
revoke execute on function public.admin_user_activity(uuid) from public, anon;
revoke execute on function public.admin_user_info(uuid) from public, anon;
revoke execute on function public.can_interact() from public, anon;
revoke execute on function public.is_admin() from public, anon;
revoke execute on function public.save_push_sub(text, text, text) from public, anon;

grant execute on function public.admin_dashboard(), public.admin_delete_content(text, text, text), public.admin_delete_many(text, text[], text),
  public.admin_delete_user(uuid, text), public.admin_delete_user_posts(uuid, text), public.admin_edit_profile(uuid, text, text, text, boolean, text),
  public.admin_handle_report(bigint, text, text, boolean), public.admin_hide(text, text, boolean, text), public.admin_notify(uuid, text, text),
  public.admin_restore(bigint), public.admin_role(), public.admin_set_avatar(uuid, text, text), public.admin_set_status(uuid, text, integer, text),
  public.admin_user_activity(uuid), public.admin_user_info(uuid), public.can_interact(), public.is_admin(), public.save_push_sub(text, text, text)
  to authenticated;
