-- CHAT-03: app actions on the chat bus.
--
-- A remote participant with no filesystem (Windows browser) writing a
-- requirement or a note is an event the agents waiting on the bus should see
-- without a human relaying it. Triggers emit one envelope into #team for
-- team_members' writes; test accounts that are not on the team stay silent so
-- the gate does not fill the channel with its own fixtures.
create or replace function public.chat_notify_app_event()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  actor text := lower(coalesce(auth.jwt() ->> 'email', ''));
  line text;
begin
  if actor = '' or not exists (select 1 from public.team_members where member = actor) then
    return new;
  end if;
  if tg_table_name = 'vr_reqs' then
    line := 'vr: new requirement ' || coalesce(nullif(new.ref, ''), '(no ref)')
      || ' — ' || left(coalesce(nullif(new.title, ''), nullif(new.statement, ''), 'untitled'), 180);
  elsif tg_table_name = 'vn_notes' then
    line := 'vn: note "' || left(coalesce(nullif(new.title, ''), 'untitled'), 100) || '"'
      || case when coalesce(new.is_public, false) then ' published' else ' written' end;
  else
    return new;
  end if;
  insert into public.chat_messages(channel, from_member, kind, body, transport)
    values ('team', actor, 'event', line, 'app');
  return new;
end $$;

drop trigger if exists vr_reqs_chat_event on public.vr_reqs;
create trigger vr_reqs_chat_event after insert on public.vr_reqs
  for each row execute function public.chat_notify_app_event();

drop trigger if exists vn_notes_chat_event on public.vn_notes;
create trigger vn_notes_chat_event after insert on public.vn_notes
  for each row execute function public.chat_notify_app_event();

drop trigger if exists vn_notes_chat_publish on public.vn_notes;
create trigger vn_notes_chat_publish after update of is_public on public.vn_notes
  for each row when (old.is_public is distinct from new.is_public and new.is_public)
  execute function public.chat_notify_app_event();

revoke all on function public.chat_notify_app_event() from public, anon;
grant execute on function public.chat_notify_app_event() to authenticated;
