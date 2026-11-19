begin;

create table public.blockchain_worker_cursors (
  worker_name text primary key check (worker_name = 'pending_events'),
  cursor_created_at timestamptz,
  cursor_event_id uuid,
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  check ((cursor_created_at is null) = (cursor_event_id is null))
);

insert into public.blockchain_worker_cursors (worker_name)
values ('pending_events');

alter table public.blockchain_worker_cursors enable row level security;
revoke all on table public.blockchain_worker_cursors
  from public, anon, authenticated, service_role;
grant select, update on table public.blockchain_worker_cursors to service_role;

comment on table public.blockchain_worker_cursors is
  'Durable keyset cursor for bounded Blockchain pending-event scans. Cursor updates use compare-and-swap.';

create table public.blockchain_event_integrity_issues (
  event_id uuid primary key
    references public.blockchain_events (id) on delete cascade,
  stored_event_data_hash text,
  computed_event_data_hash text,
  reason text not null,
  last_detected_at timestamptz not null default pg_catalog.clock_timestamp()
);

create index blockchain_event_integrity_issues_last_detected_idx
  on public.blockchain_event_integrity_issues (last_detected_at desc);

alter table public.blockchain_event_integrity_issues enable row level security;
revoke all on table public.blockchain_event_integrity_issues
  from public, anon, authenticated, service_role;
grant select, insert, update, delete
  on table public.blockchain_event_integrity_issues to service_role;

comment on table public.blockchain_event_integrity_issues is
  'Current Blockchain Outbox integrity failures; the original event payload and hash remain unchanged.';

create index if not exists idx_blockchain_events_pending_scan_cursor
  on public.blockchain_events (created_at, id)
  where tx_status = 'pending' and transaction_hash is null;

commit;
