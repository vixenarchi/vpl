-- TEAM-02 backfill after 0.11.1: pending=true rows for accounts that already
-- exist were stored by the old schema default (vr, vz, vd, vc, va). They grant
-- nothing and block an edit-grantee from passing access on. Clear pending on
-- every such row where the addressed account exists; genuine invitations to
-- addresses without an account stay pending.
do $$
declare
  t text;
begin
  foreach t in array array['vi_shares','vr_shares','vz_shares','vd_shares','vc_shares','va_shares'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter table public.%I disable trigger %I', t, t || '_guard');
    execute format($f$
      update public.%I s set pending = false
       where s.pending = true
         and s.email is not null
         and exists (select 1 from auth.users u where lower(u.email) = lower(btrim(s.email)))
    $f$, t);
    execute format('alter table public.%I enable trigger %I', t, t || '_guard');
  end loop;
end $$;
