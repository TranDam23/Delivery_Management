alter table public.blockchain_events
  add column delivery_event_id uuid null;

alter table public.blockchain_events
  add constraint blockchain_events_delivery_event_id_fkey
  foreign key (delivery_event_id)
  references public.delivery_events (id)
  on delete restrict;

create unique index idx_blockchain_events_delivery_event_id
  on public.blockchain_events (delivery_event_id);

alter table public.blockchain_events
  alter column event_data_hash drop not null;
