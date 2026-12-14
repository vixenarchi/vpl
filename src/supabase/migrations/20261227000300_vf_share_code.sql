-- vpl · vf — the link code, minted by a trigger instead of a column default.
--
-- A DEFAULT on `code` reads well and is wrong: an insert that leaves the column
-- out is handed a code, so an email grant — which must have `code` null — arrives
-- with *both* targets filled and is refused by vf_shares_one_target. This is the
-- same fault vn fixed in `20261116002000_vpl_share_code.sql`, found here the
-- first time a folder was shared with a person.
--
-- The fix is a BEFORE INSERT trigger that decides from the row itself: no email
-- means a link and a code, an email means a person and no code. Constraints are
-- checked after BEFORE triggers, so the row is consistent by the time it is
-- validated.
--
-- Re-runnable.

alter table public.vf_shares alter column code drop default;

create or replace function public.vf_shares_mint_code()
returns trigger
language plpgsql
as $$
begin
  if new.code is null and new.email is null then
    new.code := substring(replace(gen_random_uuid()::text, '-', '') from 1 for 16);
  end if;
  return new;
end $$;

drop trigger if exists vf_shares_code on public.vf_shares;
create trigger vf_shares_code
  before insert on public.vf_shares
  for each row execute function public.vf_shares_mint_code();

comment on function public.vf_shares_mint_code() is
  'A public link needs a code, a person grant must not have one. Decided from the row, not by the client.';
