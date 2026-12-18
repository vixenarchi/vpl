-- vpl — a shared thing can wait in your bin before the link goes for good
--
-- A grant addressed to you could be declined (deleted) but not put aside: in
-- every app the shared row carried a `leave` that removed the grant on the
-- spot, and nothing in the bin ever held it. What a person wants when somebody
-- else's note sits in their list is the ordinary gesture: remove it, see it in
-- your recycle bin like everything else, restore it if you change your mind,
-- and only then remove the link for good. And "for good" on a shared row can
-- only remove *your access* — the note stays its owner's.
--
-- So each shares table learns one nullable column, `binned_at` (on an email
-- grant, the time its addressee put it in their bin), and one security-definer
-- function `<prefix>_share_bin(target, binned)` that sets or clears it for the
-- row addressed to the caller's own email. No general UPDATE policy is added:
-- an addressee must never be able to change a role, a code or a target, only
-- where their own grant sits. Deleting the grant stays the owner's or the
-- addressee's (the *_shares_leave policy) and is what "delete for good" calls.
--
-- Re-runnable.

do $$
declare
  t text;
  col text;
  prefix text;
  fn text;
begin
  foreach t in array array[
    'vn_shares', 'vi_shares', 'vr_shares', 'vz_shares',
    'vd_shares', 'vc_shares', 'va_shares', 'vf_shares'
  ] loop
    if to_regclass('public.' || t) is null then
      raise notice 'skipping % — table not present', t;
      continue;
    end if;

    execute format('alter table public.%I add column if not exists binned_at timestamptz', t);

    col := case t
      when 'vn_shares' then 'note_id'
      when 'vf_shares' then 'node_id'
      else 'project_id'
    end;
    prefix := split_part(t, '_', 1);
    fn := prefix || '_share_bin';

    execute format($f$
      create or replace function public.%I(p_target uuid, p_binned boolean default true)
      returns table (id uuid, binned_at timestamptz)
      language sql security definer
      set search_path = public, auth
      as $body$
        update public.%I s
           set binned_at = case when p_binned then now() else null end
         where s.%I = p_target
           and s.email is not null
           and lower(s.email) = lower(auth.jwt() ->> 'email')
        returning s.id, s.binned_at;
      $body$;
    $f$, fn, t, col);

    execute format('revoke all on function public.%I(uuid, boolean) from public, anon', fn);
    execute format('grant execute on function public.%I(uuid, boolean) to authenticated', fn);
    execute format('comment on column public.%I.binned_at is %L', t,
      'On an email grant: when its addressee moved the shared thing to their recycle bin. Deleting the grant is the permanent removal.');
  end loop;
end $$;
