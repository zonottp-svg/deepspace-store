-- Deep Space store schema. Run once in Supabase SQL Editor.
create table if not exists public.books (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.orders (
  code text primary key,
  phone text not null,
  status text not null default 'pending',
  total numeric not null default 0,
  data jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists orders_phone_idx on public.orders(phone);
create table if not exists public.settings (
  key text primary key,
  value jsonb not null
);
-- Lock tables: only service-role key (server) can access. No public policies.
alter table public.books enable row level security;
alter table public.orders enable row level security;
alter table public.settings enable row level security;
-- Storage buckets: pdfs/audio/slips private, covers public.
insert into storage.buckets (id,name,public) values
  ('pdfs','pdfs',false),('audio','audio',false),('slips','slips',false),('covers','covers',true)
on conflict (id) do update set public=excluded.public;
