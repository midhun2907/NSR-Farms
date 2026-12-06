-- NSR Farms Supabase PostgreSQL Schema
create table if not exists public.wages (
  id text primary key,
  date date not null,
  men_field text,
  men_count int default 0,
  men_desc text,
  men_category text,
  men_rate numeric default 0,
  women_field text,
  women_count int default 0,
  women_desc text,
  women_category text,
  women_rate numeric default 0,
  status text default 'Pending',
  created_at timestamptz default now()
);

create table if not exists public.cocoa_sales (
  id text primary key,
  date date not null,
  qty_kg numeric not null,
  rate_per_kg numeric not null,
  seller text not null,
  notes text,
  image_url text not null,
  created_at timestamptz default now()
);

create table if not exists public.expenses (
  id text primary key,
  folder text not null,
  date date not null,
  field text,
  category text not null,
  description text,
  amount numeric not null,
  image_url text,
  created_at timestamptz default now()
);

create table if not exists public.employees (
  id text primary key,
  name text not null,
  phone text not null,
  same_whatsapp boolean default true,
  whatsapp_phone text,
  doj date not null,
  yearly_salary numeric not null,
  role text,
  salary_logs jsonb default '[]'::jsonb,
  absence_logs jsonb default '[]'::jsonb,
  created_at timestamptz default now()
);

create table if not exists public.contracts (
  id text primary key,
  title text not null,
  field text,
  village text,
  asset_count text,
  owner_name text,
  lessee_name text not null,
  lessee_village text,
  lessee_phone text,
  signed_date date,
  start_date date,
  end_date date,
  harvest_cutoff_date date,
  terms_notes text,
  installments jsonb default '[]'::jsonb,
  front_image text,
  back_image text,
  created_at timestamptz default now()
);

create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null
);

alter table public.wages enable row level security;
alter table public.cocoa_sales enable row level security;
alter table public.expenses enable row level security;
alter table public.employees enable row level security;
alter table public.contracts enable row level security;
alter table public.app_settings enable row level security;

drop policy if exists "Allow all access" on public.wages;
create policy "Allow all access" on public.wages for all using (true) with check (true);

drop policy if exists "Allow all access" on public.cocoa_sales;
create policy "Allow all access" on public.cocoa_sales for all using (true) with check (true);

drop policy if exists "Allow all access" on public.expenses;
create policy "Allow all access" on public.expenses for all using (true) with check (true);

drop policy if exists "Allow all access" on public.employees;
create policy "Allow all access" on public.employees for all using (true) with check (true);

drop policy if exists "Allow all access" on public.contracts;
create policy "Allow all access" on public.contracts for all using (true) with check (true);

drop policy if exists "Allow all access" on public.app_settings;
create policy "Allow all access" on public.app_settings for all using (true) with check (true);
