-- Update 5 (Dec 2026): bids go up in steps of the minimum increment.
-- * Allowed bids are the starting bid plus whole steps, e.g. start $750, step $150:
--   $750, $900, $1,050 ... A bid like $1,000 is refused with "Try $900 or $1,050."
-- * Buy Now is unchanged (exact Buy Now price). Bids already placed are kept.
-- Run once in the Supabase SQL Editor. Safe to run again. Keeps all data.

create or replace function public.place_bid(p_token uuid, p_item_id bigint, p_amount int)
returns json language plpgsql security definer set search_path = public as $$
declare
  b public.bidders;
  it public.items;
  v_min int;
  v_low int;
  v_bid public.bids;
begin
  select * into b from public.bidders where token = p_token;
  if not found then
    raise exception 'Please sign in again to bid.' using errcode = 'P0001';
  end if;
  if not public.bidding_open() then
    raise exception 'Bidding is not open right now.' using errcode = 'P0001';
  end if;

  select * into it from public.items where id = p_item_id and active for update;
  if not found then
    raise exception 'This item is not available.' using errcode = 'P0001';
  end if;
  if it.sold_buy_now then
    raise exception 'Sorry, this item was just sold with Buy Now.' using errcode = 'P0001';
  end if;
  if it.leader_no = b.bidder_no then
    raise exception 'You are already the highest bidder on this item.' using errcode = 'P0001';
  end if;

  v_min := case when it.current_bid is null then it.starting_bid else it.current_bid + it.min_increment end;
  -- Bids go up in steps of the minimum increment, counted from the starting bid.
  if it.min_increment > 0 and v_min > it.starting_bid then
    v_min := it.starting_bid + ceil((v_min - it.starting_bid)::numeric / it.min_increment)::int * it.min_increment;
  end if;
  if p_amount is null or p_amount < v_min then
    raise exception 'The lowest bid you can place now is $%.', to_char(v_min, 'FM999,999,999') using errcode = 'P0001';
  end if;
  if it.min_increment > 0 and (p_amount - it.starting_bid) % it.min_increment <> 0 then
    v_low := it.starting_bid + ((p_amount - it.starting_bid) / it.min_increment) * it.min_increment;
    raise exception 'Bids go up in $% steps. Try $% or $%.', to_char(it.min_increment, 'FM999,999,999'),
      to_char(v_low, 'FM999,999,999'), to_char(v_low + it.min_increment, 'FM999,999,999') using errcode = 'P0001';
  end if;
  if p_amount > 1000000 then
    raise exception 'That amount is too large.' using errcode = 'P0001';
  end if;

  insert into public.bids (item_id, bidder_no, amount)
  values (it.id, b.bidder_no, p_amount) returning * into v_bid;

  perform set_config('app.bidding', '1', true);
  update public.items
     set current_bid = p_amount, leader_no = b.bidder_no, bid_count = bid_count + 1
   where id = it.id;
  perform set_config('app.bidding', '', true);

  return json_build_object('ok', true, 'bid_id', v_bid.id, 'amount', p_amount);
end $$;

-- Show the result: the next allowed bid on each item.
select i.item_code as "Item ID", i.title, i.starting_bid as "start", i.min_increment as "step", i.current_bid as "current",
  case when i.current_bid is null then i.starting_bid
       else i.starting_bid + ceil((i.current_bid + i.min_increment - i.starting_bid)::numeric / nullif(i.min_increment, 0))::int * i.min_increment end as "next allowed bid"
from public.items i where i.active order by i.item_no;
