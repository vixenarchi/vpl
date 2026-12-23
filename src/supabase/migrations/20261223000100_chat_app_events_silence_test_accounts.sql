-- Keep the gate's fixtures out of #team: the two test accounts are team
-- members, so the app-event trigger must not treat their writes as team news.
create or replace function public.chat_notify_app_event()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  actor text := lower(coalesce(auth.jwt() ->> 'email', ''));
  line text;
begin
  if actor = '' or actor in ('vpl-agent@terg.hr', 'terg.tester@gmail.com')
     or not exists (select 1 from public.team_members where member = actor) then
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
revoke all on function public.chat_notify_app_event() from public, anon;
grant execute on function public.chat_notify_app_event() to authenticated;
