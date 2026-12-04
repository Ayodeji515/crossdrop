create table if not exists public.crossdrop_sessions (
  id uuid primary key,
  owner text not null,
  guest text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists public.crossdrop_signals (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.crossdrop_sessions(id) on delete cascade,
  sender text not null,
  kind text not null check (kind in ('join', 'offer', 'answer', 'ice')),
  payload jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists crossdrop_signals_session_cursor
  on public.crossdrop_signals (session_id, id);

alter table public.crossdrop_sessions enable row level security;
alter table public.crossdrop_signals enable row level security;

revoke all on public.crossdrop_sessions, public.crossdrop_signals from anon, authenticated;
grant all on public.crossdrop_sessions, public.crossdrop_signals to service_role;
grant usage, select on sequence public.crossdrop_signals_id_seq to service_role;
