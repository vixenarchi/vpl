-- chat_unread scanned every message since the member's last read — a channel
-- with 680k messages made the whole chat page time out on the hosted database
-- ("canceling statement due to statement timeout"). Now it counts at most 99:
-- the subquery stops at LIMIT 99, so the number shown is "99+" and the cost is
-- bounded whatever the channel holds.

create or replace function public.chat_unread(p_member text)
returns table(channel text, unread bigint)
language sql
security definer
set search_path to 'public'
as $$
  select c.id as channel,
         coalesce((
           select count(*) from (
             select 1
               from public.chat_messages m
              where m.channel = c.id
                and m.from_member <> p_member
                and m.at > coalesce(r.last_read_at, now() - interval '1 day')
              limit 99
           ) s
         ), 0)::bigint as unread
    from public.chat_channels c
    left join public.chat_reads r
      on r.channel = c.id and r.member = p_member
   order by c.id;
$$;
