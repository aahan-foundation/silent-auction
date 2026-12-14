-- Update 11 (Dec 2026): an optional custom line per item, shown under the title on phones and the stage
-- (in place of the Item ID, which is now only shown in the admin panel and the winners Excel).
-- Run once in the Supabase SQL Editor. Safe to run again. Keeps all data.

alter table public.items add column if not exists custom_line_1 text;
do $$ begin
  alter table public.items add constraint items_custom_line_1_len check (custom_line_1 is null or char_length(custom_line_1) <= 80);
exception when duplicate_object then null; end $$;

-- Show the result: every item now has an (empty) custom line.
select item_no as "order", item_code as "Item ID", title, coalesce(custom_line_1, '(blank)') as "custom line"
from public.items order by item_no;
