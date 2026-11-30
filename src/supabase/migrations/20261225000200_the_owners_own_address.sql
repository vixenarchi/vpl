-- The person who owns this project signed in with Google and landed on the wrong
-- host: the OAuth round trip works, but Supabase sends everybody back to the
-- project's Site URL unless the address they came from is on its redirect list.
-- That list is in the dashboard, not in SQL, so the address is fixed there.
--
-- This is the other half. Google sign-in is not `@terg.hr`, so the domain trigger
-- does not reach it, and an account with no role sees nothing to edit. The owner
-- of the project is not an exception to be argued about later; the address is
-- written down here, with the reason, so the next person can see who it is.
insert into public.user_roles (user_id, role)
select u.id, 'admin'::public.app_role
from auth.users u
where lower(u.email) = 'vladimir.ergovic@gmail.com'
on conflict (user_id, role) do nothing;
