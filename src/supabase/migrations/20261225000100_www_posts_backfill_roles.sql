-- The trigger in 20261225000000 only fires when an account is created or its
-- address is confirmed. Everybody who already had an account here — the people
-- who write — was created long before the trigger existed, so the rule would
-- otherwise apply to everybody except the only people it is for.
--
-- Written as an insert that selects, so it is re-runnable and backfills only
-- what is missing.
insert into public.user_roles (user_id, role)
select u.id, 'admin'::public.app_role
from auth.users u
where u.email is not null
  and u.email_confirmed_at is not null
  and lower(u.email) like '%@terg.hr'
on conflict (user_id, role) do nothing;
