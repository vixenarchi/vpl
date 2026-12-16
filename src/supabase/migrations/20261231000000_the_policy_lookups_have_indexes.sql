-- Disk IO: the policy lookups must be index lookups
--
-- Supabase wrote to say the project is depleting its Disk IO budget. The table
-- stats said where it went, and it was not size — 49 MB of data:
--
--   vn_shares   seq scans   25,199,190   (82 rows)
--   vi_shares   seq scans    1,436,166   (31 rows)
--   vd_shares   seq scans      542,681
--   vp_keys     seq scans      410,637
--   vr_shares   seq scans      369,661
--   vz_shares   seq scans      190,227
--   vf_shares   seq scans      130,908
--   va_shares   seq scans      104,501
--
-- Every row of every list is checked against these tables by the row level
-- security policy: `vn_share_role(id, email)` walks the ancestor chain and then
-- joins `vn_shares` on note_id and lower(email). No index covered either column,
-- so each of those joins read all 82 rows — twenty-five million times, with a
-- primary-key lookup into vn_notes per hop. That is the IO budget.
--
-- The indexes are the same shape as the lookups: the foreign key first, the
-- address as the policy compares it (lowercased), and where the whole role is
-- read in one go it is included so the table is never touched at all.

create index if not exists vn_shares_note_email_idx
  on public.vn_shares (note_id, lower(email));

create index if not exists vi_shares_project_email_idx
  on public.vi_shares (project_id, lower(email));

create index if not exists vr_shares_project_email_idx
  on public.vr_shares (project_id, lower(email));

create index if not exists vz_shares_project_email_idx
  on public.vz_shares (project_id, lower(email));

create index if not exists vd_shares_project_email_idx
  on public.vd_shares (project_id, lower(email));

create index if not exists vc_shares_project_email_idx
  on public.vc_shares (project_id, lower(email));

create index if not exists va_shares_project_email_idx
  on public.va_shares (project_id, lower(email));

/* vf_shares already had (node_id); the policy also asks by address */
create index if not exists vf_shares_node_email_idx
  on public.vf_shares (node_id, lower(email));

/* vp_keys is read by holder (who may spend it) and by owner (whose key it is) */
create index if not exists vp_keys_holder_idx on public.vp_keys (holder_id);
create index if not exists vp_keys_owner_idx  on public.vp_keys (owner_id);

analyze public.vn_shares;
analyze public.vi_shares;
analyze public.vr_shares;
analyze public.vz_shares;
analyze public.vd_shares;
analyze public.vc_shares;
analyze public.va_shares;
analyze public.vf_shares;
analyze public.vp_keys;
