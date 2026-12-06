-- Update 4 (Dec 2026): automatic Item IDs (like KR-482) and reordering.
-- * Every item gets a unique Item ID: 2 letters, a dash, 3 digits. Bidders see it.
--   It's set once by the database and never changes (reordering, editing).
-- * The item number (1, 2, 3...) is only the order, managed by the admin panel.
-- Run once in the Supabase SQL Editor. Safe to run again. Keeps all data.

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

-- Show the result.
select item_no as "order", item_code as "Item ID", title from public.items order by item_no;
