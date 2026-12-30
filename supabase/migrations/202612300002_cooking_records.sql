begin;

create table public.cooking_records (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  check_date date not null,
  cook_count integer not null check (cook_count > 0),
  primary key (user_id, check_date)
);

alter table public.cooking_records enable row level security;
revoke all on public.cooking_records from public, anon, authenticated;
grant select, insert, update, delete on public.cooking_records to authenticated;

create policy own_cooking_records on public.cooking_records
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

commit;
