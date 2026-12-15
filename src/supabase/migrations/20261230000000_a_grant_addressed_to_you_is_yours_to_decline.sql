-- vpl — a grant addressed to you is yours to decline
--
-- Every app lets an owner take a share back. None of them let the *recipient*
-- take one away. The policies were written from the owner's side:
--
--   vn_shares_owner_all   for all using (owner_id = auth.uid())
--   vn_shares_for_me      for select using (email = mine)
--
-- so a note somebody shared with you could only leave your rail when *they*
-- decided it should. If they never did, it stayed for ever: in your tree, in
-- your search, in every count of "what is on this screen". The only way out was
-- an account deletion. That is not a permission model, it is a one-way door
-- drawn as if it were one.
--
-- This adds the missing half to all eight apps: a grant addressed to your own
-- address may be deleted by you. Nothing else changes. A public code is not
-- addressed to anybody, so a code is still the owner's alone to kill, and a
-- grant you receive still cannot be re-granted onward.
--
-- Why delete rather than hide: the row is the truth both sides read. Hiding it
-- would make the owner's "shared with" list say a thing the recipient's screen
-- contradicts — the same shape that made "20 KB" wrong. If the owner still
-- wants you to have it, they share it again, and the new grant is a new
-- decision on their part, which is exactly what it is.
--
-- Re-runnable.

do $$
declare
  t text;
begin
  foreach t in array array[
    'vn_shares', 'vi_shares', 'vr_shares', 'vz_shares',
    'vd_shares', 'vc_shares', 'va_shares', 'vf_shares'
  ] loop
    if to_regclass('public.' || t) is null then
      raise notice 'skipping % — table not present', t;
      continue;
    end if;

    execute format('drop policy if exists %I on public.%I', t || '_leave', t);
    execute format($f$
      create policy %I on public.%I
        for delete to authenticated
        using (email is not null and lower(email) = lower(auth.jwt() ->> 'email'))
    $f$, t || '_leave', t);
  end loop;
end $$;

-- One sentence, once, for whoever reads the policies next: each of these tables
-- now has two people who can remove a row, and they are the two people the row
-- is about.
comment on table public.vn_shares is
  'Public links and person grants. The owner removes their own grants; an addressee may delete a grant addressed to their own address (they leave). A code is answered by vn_read_share() and vn_link_info().';
