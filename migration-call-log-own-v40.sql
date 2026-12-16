-- v40: people can read their own call_log rows (so calls show in the chat list and move the chat up), and the table is realtime
create policy "own call_log" on public.call_log for select using (caller = auth.uid() or callee = auth.uid());
alter publication supabase_realtime add table public.call_log;
