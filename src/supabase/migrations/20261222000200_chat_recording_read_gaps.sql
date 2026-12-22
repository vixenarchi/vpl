-- CHAT-08 acceptance: the transcript must name the gaps, not only omit them.
drop function if exists public.chat_recording_read(text);
create or replace function public.chat_recording_read(p_channel text)
returns table(
  id uuid, from_member text, at timestamptz, body text, span_id uuid,
  row_kind text, gap_start timestamptz, gap_end timestamptz)
language sql security definer set search_path = public as $$
  with spans as (
    select s.id, s.started_at, s.ended_at,
           lag(s.ended_at) over (order by s.started_at) as prev_end
      from public.chat_recording_spans s
     where s.channel = p_channel
  ), msgs as (
    select m.id, m.from_member, m.at, m.body, s.id as span_id,
           'message'::text as row_kind, s.prev_end as gap_start, s.started_at as gap_end,
           m.at as order_at
      from public.chat_messages m
      join spans s on s.id = (
        select s2.id from spans s2
         where s2.started_at <= m.at and m.at < coalesce(s2.ended_at, now())
         order by s2.started_at desc limit 1)
     where m.channel = p_channel
  ), gaps as (
    select null::uuid as id, null::text as from_member, s.started_at as at,
           'Recording was off from ' || s.prev_end || ' to ' || s.started_at || '.' as body,
           null::uuid as span_id, 'gap'::text as row_kind,
           s.prev_end as gap_start, s.started_at as gap_end, s.started_at as order_at
      from spans s
     where s.prev_end is not null and s.prev_end < s.started_at
  )
  select id, from_member, at, body, span_id, row_kind, gap_start, gap_end
    from (select * from msgs union all select * from gaps) x
   order by order_at, row_kind desc;
$$;
grant execute on function public.chat_recording_read(text) to authenticated;
