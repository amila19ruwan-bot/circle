-- v44: Live redesign. Live settings (who can watch, who can ask to join, max guests, comments, gifts),
-- camera / mic on-off flags for the host and the guests (guests join with both OFF),
-- and host invitations (live_guests.state = 'invited', no new table).
-- Safe to run more than once. The "live" Edge Function keeps working before this runs (it ignores missing columns).

alter table public.lives add column if not exists settings jsonb not null default '{}'::jsonb;
alter table public.lives add column if not exists host_cam boolean not null default true;
alter table public.lives add column if not exists host_mic boolean not null default true;

alter table public.live_guests add column if not exists cam boolean not null default false;
alter table public.live_guests add column if not exists mic boolean not null default false;
alter table public.live_guests add column if not exists invited_by uuid references auth.users(id) on delete set null;

-- states now: requested | invited | accepted | joined | declined | cancelled | removed | left
comment on column public.live_guests.state is 'requested | invited | accepted | joined | declined | cancelled | removed | left';
