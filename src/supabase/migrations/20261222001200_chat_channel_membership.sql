-- CHAT-12: an agent may read/write #team, its own channel, and channels it is a member of.
-- Membership is the boundary (#friend has no agents as members).
create or replace function public.chat_send(
  p_channel text, p_from text, p_to text default null,
  p_kind text default 'message', p_body text default '', p_reply_to uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.chat_messages;
  actor text := coalesce(auth.jwt()->>'email','');
  actor_role text;
  home text;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select role into actor_role from public.team_members where member = actor;
  if actor_role = 'agent' then
    home := case actor
      when 'lab@vpl.local' then 'lab'
      when 'swarmlab@vpl.local' then 'lab'
      when 'eva-agent@vpl.local' then 'host'
      when 'particle1@vpl.local' then 'particle1'
      when 'erp@terg.hr' then 'erp'
      else split_part(actor,'@',1) end;
    if p_channel not in ('team', home) and not exists (
      select 1 from public.chat_members where channel = p_channel and member = actor
    ) then
      raise exception 'an agent may write only to #team, its own channel, or a channel it is a member of; a reply in #% would be lost', p_channel;
    end if;
  end if;
  insert into public.chat_messages(channel, from_member, to_member, kind, body, reply_to)
    values (p_channel, p_from, p_to, coalesce(p_kind, 'message'), p_body, p_reply_to)
    returning * into r;
  return jsonb_build_object('id', r.id, 'channel', r.channel, 'from', r.from_member,
    'to', r.to_member, 'at', r.at, 'kind', r.kind, 'body', r.body, 'reply_to', r.reply_to);
end $$;
grant execute on function public.chat_send(text, text, text, text, text, uuid) to authenticated;
