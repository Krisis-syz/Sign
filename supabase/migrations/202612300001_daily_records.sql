begin;

create table public.tennis_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  check_date date not null,
  duration_minutes integer check (duration_minutes between 1 and 1440)
);

create index tennis_records_user_date on public.tennis_records (user_id, check_date);

create table public.weight_records (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  check_date date not null,
  weight_kg numeric(5,2) not null check (weight_kg > 0 and weight_kg < 1000),
  primary key (user_id, check_date)
);

alter table public.tennis_records enable row level security;
alter table public.weight_records enable row level security;

revoke all on public.tennis_records, public.weight_records from public, anon, authenticated;
grant select, insert, update, delete on public.tennis_records, public.weight_records to authenticated;

create policy own_tennis_records on public.tennis_records
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy own_weight_records on public.weight_records
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

commit;
