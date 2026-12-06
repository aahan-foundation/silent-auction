-- Makes aahanfoundation2025@gmail.com the only auction admin.
-- Run in the Supabase SQL Editor after schema.sql.
insert into public.admins (email) values ('aahanfoundation2025@gmail.com')
on conflict do nothing;
select email as admin_email from public.admins;
