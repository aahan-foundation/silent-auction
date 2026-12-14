-- =====================================================================
-- Aahan Foundation Silent Auction — database setup for Supabase
-- Run this once in the Supabase SQL Editor of a fresh project.
-- Safe to run again: it only adds what's missing and never deletes data.
-- =====================================================================

-- ---------- Tables ----------------------------------------------------

create table if not exists public.settings (
  id            int primary key default 1 check (id = 1),
  event_name    text not null default 'Aahan Foundation Annual Gala 2026 Auction',
  open_at       timestamptz not null default (now() + interval '1 day'),
  close_at      timestamptz not null default (now() + interval '2 days'),
  test_mode     boolean not null default true,
  items_version bigint not null default 1,
  updated_at    timestamptz not null default now()
);
insert into public.settings (id) values (1) on conflict do nothing;

create table if not exists public.admins (
  email text primary key
);

create table if not exists public.items (
  id            bigint generated always as identity primary key,
  item_no       int not null,
  title         text not null check (length(title) between 1 and 200),
  description   text not null default '',
  donor         text not null default '',
  starting_bid  int  not null check (starting_bid >= 1),
  min_increment int  not null default 5 check (min_increment >= 1),
  buy_now       int  check (buy_now is null or buy_now >= 1),
  images        text[] not null default '{}',
  active        boolean not null default true,
  -- live state, maintained by the bidding functions
  current_bid   int,
  leader_no     int,
  bid_count     int not null default 0,
  sold_buy_now  boolean not null default false,
  created_at    timestamptz not null default now()
);

create table if not exists public.bidders (
  id          uuid primary key default gen_random_uuid(),
  bidder_no   int  not null unique check (bidder_no between 100 and 999),
  name        text not null,
  email       text not null unique,
  phone       text not null,
  token       uuid not null unique default gen_random_uuid(),
  paid        boolean not null default false,
  picked_up   boolean not null default false,
  created_at  timestamptz not null default now()
);

create table if not exists public.bids (
  id          bigint generated always as identity primary key,
  item_id     bigint not null references public.items(id) on delete cascade,
  bidder_no   int    not null,
  amount      int    not null check (amount >= 1),
  is_buy_now  boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists bids_item_idx on public.bids(item_id, amount desc);
create index if not exists bids_bidder_idx on public.bids(bidder_no);

-- ---------- Helpers ---------------------------------------------------

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.admins
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  ) and coalesce(auth.role(), '') = 'authenticated';
$$;

-- Bump items_version whenever an admin changes item details, so phones reload items.
create or replace function public.bump_items_version() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('app.bidding', true), '') = '1' then
    return null;
  end if;
  update public.settings set items_version = items_version + 1, updated_at = now() where id = 1;
  return null;
end $$;

drop trigger if exists items_version_trg on public.items;
create trigger items_version_trg after insert or update or delete on public.items
  for each statement execute function public.bump_items_version();

-- Is bidding allowed right now? Always follows the open and close times.
-- (Test mode is only a practice label: banner on every screen, test data to erase.)
create or replace function public.bidding_open() returns boolean
language sql stable security definer set search_path = public as $$
  select now() >= s.open_at and now() < s.close_at
  from public.settings s where s.id = 1;
$$;

-- ---------- Public functions (no login) -------------------------------

-- Join or rejoin. Same email + matching last 4 phone digits => same bidder number.
create or replace function public.join_auction(p_name text, p_email text, p_phone text)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_name  text := trim(coalesce(p_name, ''));
  v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  b public.bidders;
  v_no int;
  tries int := 0;
begin
  if length(v_name) < 2 or length(v_name) > 100 then
    raise exception 'Please enter your full name.' using errcode = 'P0001';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 200 then
    raise exception 'Please enter a valid email address.' using errcode = 'P0001';
  end if;
  if length(v_phone) < 10 or length(v_phone) > 15 then
    raise exception 'Please enter a valid phone number (at least 10 digits).' using errcode = 'P0001';
  end if;

  select * into b from public.bidders where email = v_email;
  if found then
    if right(regexp_replace(b.phone, '\D', '', 'g'), 4) = right(v_phone, 4) then
      return json_build_object('bidder_no', b.bidder_no, 'token', b.token, 'name', b.name, 'returning', true);
    end if;
    raise exception 'This email is already registered with a different phone number. Use the phone number you registered with.' using errcode = 'P0001';
  end if;

  loop
    v_no := 100 + floor(random() * 900)::int;
    exit when not exists (select 1 from public.bidders where bidder_no = v_no);
    tries := tries + 1;
    if tries > 5000 then
      raise exception 'No bidder numbers left. Please see the auction desk.' using errcode = 'P0001';
    end if;
  end loop;

  insert into public.bidders (bidder_no, name, email, phone)
  values (v_no, v_name, v_email, v_phone)
  returning * into b;
  return json_build_object('bidder_no', b.bidder_no, 'token', b.token, 'name', b.name, 'returning', false);
exception when unique_violation then
  -- two sign-ups with the same email at the same instant: retry once as a rejoin
  select * into b from public.bidders where email = v_email;
  if found and right(regexp_replace(b.phone, '\D', '', 'g'), 4) = right(v_phone, 4) then
    return json_build_object('bidder_no', b.bidder_no, 'token', b.token, 'name', b.name, 'returning', true);
  end if;
  raise exception 'Please try again.' using errcode = 'P0001';
end $$;

-- Get your bidder number back on a new device with email + last 4 phone digits.
create or replace function public.recover_bidder(p_email text, p_last4 text)
returns json language plpgsql security definer set search_path = public as $$
declare
  b public.bidders;
begin
  select * into b from public.bidders where email = lower(trim(coalesce(p_email, '')));
  if not found or right(regexp_replace(b.phone, '\D', '', 'g'), 4) <> regexp_replace(coalesce(p_last4, ''), '\D', '', 'g') then
    raise exception 'We couldn''t find a bidder with that email and phone number.' using errcode = 'P0001';
  end if;
  return json_build_object('bidder_no', b.bidder_no, 'token', b.token, 'name', b.name, 'returning', true);
end $$;

-- Check a saved token is still valid (e.g. after the admin resets test data).
create or replace function public.whoami(p_token uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('bidder_no', bidder_no, 'name', name)
  from public.bidders where token = p_token;
$$;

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
  -- The current leader may raise their own bid (at least one step higher, like anyone else).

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

create or replace function public.buy_now(p_token uuid, p_item_id bigint)
returns json language plpgsql security definer set search_path = public as $$
declare
  b public.bidders;
  it public.items;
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
  if it.buy_now is null or coalesce(it.current_bid, 0) >= it.buy_now then
    raise exception 'Buy Now is no longer available for this item.' using errcode = 'P0001';
  end if;

  insert into public.bids (item_id, bidder_no, amount, is_buy_now)
  values (it.id, b.bidder_no, it.buy_now, true) returning * into v_bid;

  perform set_config('app.bidding', '1', true);
  update public.items
     set current_bid = it.buy_now, leader_no = b.bidder_no, bid_count = bid_count + 1, sold_buy_now = true
   where id = it.id;
  perform set_config('app.bidding', '', true);

  return json_build_object('ok', true, 'bid_id', v_bid.id, 'amount', it.buy_now);
end $$;

-- One cheap call that phones make every few seconds.
create or replace function public.poll(p_since bigint default 0)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'now', now(),
    'settings', (select json_build_object('event_name', event_name, 'open_at', open_at, 'close_at', close_at,
                                          'test_mode', test_mode, 'items_version', items_version)
                 from public.settings where id = 1),
    'bids', coalesce((select json_agg(x order by x.id) from (
               select id, item_id, bidder_no, amount, is_buy_now, created_at
               from public.bids where id > coalesce(p_since, 0) order by id limit 500) x), '[]'::json),
    'max_bid_id', (select coalesce(max(id), 0) from public.bids)
  );
$$;

-- ---------- Admin functions -------------------------------------------

create or replace function public.admin_recompute_item(p_item_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare top public.bids;
begin
  select * into top from public.bids where item_id = p_item_id order by amount desc, id asc limit 1;
  update public.items set
    current_bid  = top.amount,
    leader_no    = top.bidder_no,
    bid_count    = (select count(*) from public.bids where item_id = p_item_id),
    sold_buy_now = coalesce((select bool_or(is_buy_now) from public.bids where item_id = p_item_id), false)
  where id = p_item_id;
end $$;

create or replace function public.admin_delete_bid(p_bid_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v_item bigint;
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  delete from public.bids where id = p_bid_id returning item_id into v_item;
  if v_item is not null then perform public.admin_recompute_item(v_item); end if;
end $$;

-- Wipe bids (and optionally bidders). Used after a test run.
create or replace function public.admin_reset(p_include_bidders boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  delete from public.bids where true;
  update public.items set current_bid = null, leader_no = null, bid_count = 0, sold_buy_now = false where true;
  if p_include_bidders then
    delete from public.bidders where true;
  end if;
end $$;

-- ---------- Row level security ----------------------------------------

alter table public.settings enable row level security;
alter table public.admins   enable row level security;
alter table public.items    enable row level security;
alter table public.bidders  enable row level security;
alter table public.bids     enable row level security;

drop policy if exists settings_read  on public.settings;
drop policy if exists settings_admin on public.settings;
create policy settings_read  on public.settings for select using (true);
create policy settings_admin on public.settings for update using (public.is_admin()) with check (public.is_admin());

drop policy if exists admins_self on public.admins;
create policy admins_self on public.admins for select using (public.is_admin());

drop policy if exists items_read  on public.items;
drop policy if exists items_admin on public.items;
create policy items_read  on public.items for select using (active or public.is_admin());
create policy items_admin on public.items for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists bidders_admin on public.bidders;
create policy bidders_admin on public.bidders for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists bids_read on public.bids;
create policy bids_read on public.bids for select using (true);
-- no insert/update/delete policies on bids: only the functions above can write

-- Table access (row level security above still decides which rows).
grant usage on schema public to anon, authenticated;
grant select on public.settings, public.items, public.bids to anon, authenticated;
grant select, update on public.settings to authenticated;
grant select, insert, update, delete on public.items, public.bidders to authenticated;
grant select on public.admins to authenticated;

-- Bidders' personal details are never readable without the admin login.
revoke all on public.bidders from anon;
revoke insert, update, delete on public.bids, public.items, public.settings, public.admins from anon;

grant execute on function public.join_auction(text, text, text) to anon, authenticated;
grant execute on function public.recover_bidder(text, text)     to anon, authenticated;
grant execute on function public.whoami(uuid)                   to anon, authenticated;
grant execute on function public.place_bid(uuid, bigint, int)   to anon, authenticated;
grant execute on function public.buy_now(uuid, bigint)          to anon, authenticated;
grant execute on function public.poll(bigint)                   to anon, authenticated;
grant execute on function public.admin_delete_bid(bigint)       to authenticated;
grant execute on function public.admin_reset(boolean)           to authenticated;
revoke execute on function public.admin_recompute_item(bigint) from public, anon, authenticated;

-- ---------- Live updates (stage screen + admin) -----------------------

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.bids;     exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.items;    exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.settings; exception when duplicate_object then null; end;
  end if;
end $$;

-- ---------- Photo storage ---------------------------------------------

do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public) values ('item-images', 'item-images', true)
    on conflict (id) do nothing;

    drop policy if exists "item images public read" on storage.objects;
    drop policy if exists "item images admin write" on storage.objects;
    drop policy if exists "item images admin delete" on storage.objects;
    create policy "item images public read" on storage.objects for select
      using (bucket_id = 'item-images');
    create policy "item images admin write" on storage.objects for insert to authenticated
      with check (bucket_id = 'item-images' and public.is_admin());
    create policy "item images admin delete" on storage.objects for delete to authenticated
      using (bucket_id = 'item-images' and public.is_admin());
  end if;
end $$;

-- ---------- Item IDs (like KR-482) and ordering (Update 4) ----------

-- 1. A unique, readable code. Leaves out I, O and Q so they aren't confused with 1 and 0.
create or replace function public.new_item_code() returns text
language plpgsql volatile security definer set search_path = public as $$
declare
  letters constant text := 'ABCDEFGHJKLMNPRSTUVWXYZ';
  c text;
begin
  loop
    c := substr(letters, 1 + floor(random() * length(letters))::int, 1)
      || substr(letters, 1 + floor(random() * length(letters))::int, 1)
      || '-' || (100 + floor(random() * 900))::int::text;
    exit when not exists (select 1 from public.items where item_code = c);
  end loop;
  return c;
end $$;
revoke execute on function public.new_item_code() from public, anon, authenticated;

-- 2. The column, filled in for items that already exist.
alter table public.items add column if not exists item_code text;
update public.items set item_code = public.new_item_code() where item_code is null;
alter table public.items alter column item_code set not null;
do $$ begin
  alter table public.items add constraint items_item_code_key unique (item_code);
exception when duplicate_object or duplicate_table then null; end $$;

-- 3. New items (and copies) get a code automatically; nobody can change an existing one.
create or replace function public.items_set_code() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.item_code is null or new.item_code !~ '^[A-Z]{2}-[0-9]{3}$'
       or exists (select 1 from public.items where item_code = new.item_code) then
      new.item_code := public.new_item_code();
    end if;
  else
    new.item_code := old.item_code;
  end if;
  return new;
end $$;
drop trigger if exists items_code_trg on public.items;
create trigger items_code_trg before insert or update on public.items
  for each row execute function public.items_set_code();

-- 4. Reorder: the admin panel sends item ids in the new order; numbers become 1, 2, 3...
create or replace function public.admin_reorder(p_ids bigint[])
returns void language plpgsql security definer set search_path = public as $$
declare i int;
begin
  if not public.is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  for i in 1 .. coalesce(array_length(p_ids, 1), 0) loop
    update public.items set item_no = i where id = p_ids[i] and item_no is distinct from i;
  end loop;
end $$;
grant execute on function public.admin_reorder(bigint[]) to authenticated;

-- 5. Tidy the current numbers into 1, 2, 3... in their present order.
update public.items t set item_no = s.rn
from (select id, row_number() over (order by item_no, id) as rn from public.items) s
where t.id = s.id and t.item_no <> s.rn;

-- ---------- custom line (Update 11) ----------
alter table public.items add column if not exists custom_line_1 text;
do $$ begin
  alter table public.items add constraint items_custom_line_1_len check (custom_line_1 is null or char_length(custom_line_1) <= 80);
exception when duplicate_object then null; end $$;
