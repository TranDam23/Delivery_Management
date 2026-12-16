begin;

-- Phát thay đổi của các bảng cần đối soát qua Supabase Realtime cho chương trình nghe (dùng service key).
-- Các bảng này bật RLS và không có policy nên khóa công khai (anon) không nhận được dữ liệu.
do $$
declare
  v_table text;
begin
  foreach v_table in array array['orders', 'order_items', 'delivery_events', 'warehouse_events', 'cod_transactions'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    end if;
  end loop;
end;
$$;

commit;
