-- Read-only check that setup worked. Changes nothing.
select
  (select count(*) from information_schema.tables where table_schema = 'public'
     and table_name in ('settings','admins','items','bidders','bids'))            as tables_found_should_be_5,
  (select count(*) from pg_tables where schemaname = 'public' and rowsecurity
     and tablename in ('settings','admins','items','bidders','bids'))             as protected_tables_should_be_5,
  (select count(*) from storage.buckets where id = 'item-images')                as photo_bucket_should_be_1,
  (select string_agg(email, ', ') from public.admins)                            as admin_email,
  (select test_mode from public.settings where id = 1)                           as test_mode_should_be_true;
