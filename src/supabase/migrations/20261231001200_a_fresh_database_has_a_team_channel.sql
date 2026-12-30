-- A fresh database had no `team` channel — and the app-events trigger writes
-- into chat_messages on channel 'team', so the first vr_reqs insert on a clean
-- install failed with 23503 (found by tester test3012-2 in the 3012 run).
insert into public.chat_channels (id, name, kind)
values ('team', 'team', 'channel')
on conflict (id) do nothing;
