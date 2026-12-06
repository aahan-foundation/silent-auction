-- Update 1 (Dec 2026): bidding always follows the open and close times.
-- Before this update, test mode allowed bidding at any time. Now test mode is
-- only a practice label (banner on every screen; test data to erase later).
-- Run once in the Supabase SQL Editor. Safe to run again. Changes no data.
create or replace function public.bidding_open() returns boolean
language sql stable security definer set search_path = public as $$
  select now() >= s.open_at and now() < s.close_at
  from public.settings s where s.id = 1;
$$;

-- Show the result: whether bidding is open right now, and the times it uses.
select public.bidding_open() as bidding_open_now, open_at, close_at, test_mode
from public.settings where id = 1;
