-- =============================================================================
-- Migration: Đồng bộ hóa đơn từ MISA CukCuk Open API + doanh thu theo nhóm bán
--   * Giá và thuế lấy đúng theo hóa đơn CukCuk (create_order lấy giá trong thực đơn).
--   * Chạy lại không tạo trùng; hóa đơn sửa / hủy bên CukCuk được cập nhật theo.
--   * Chạy lại file này nhiều lần vẫn an toàn.
-- =============================================================================

alter table public.order_items add column if not exists channel text;
alter table public.order_items add column if not exists tax_amount numeric(14,2) not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'order_items_channel_valid') then
    alter table public.order_items add constraint order_items_channel_valid
      check (channel is null or channel in ('omakase', 'takeaway', 'alacarte', 'drink'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'order_items_tax_nonneg') then
    alter table public.order_items add constraint order_items_tax_nonneg check (tax_amount >= 0);
  end if;
end $$;

-- Mỗi hóa đơn CukCuk một dòng: trỏ tới đơn ERP tương ứng, giữ chữ ký để biết khi nào hóa đơn đổi.
create table if not exists public.cukcuk_invoices (
  ref_id       text primary key,
  ref_no       text,
  order_id     uuid references public.orders (id) on delete set null,
  signature    text not null,
  status       text not null check (status in ('synced', 'linked', 'cancelled', 'error')),
  total_amount numeric(14,2) not null default 0,        -- tổng tiền trên CukCuk, gồm thuế
  last_error   text,
  synced_at    timestamptz not null default now()
);
create index if not exists idx_cukcuk_invoices_order on public.cukcuk_invoices (order_id);
create index if not exists idx_cukcuk_invoices_status on public.cukcuk_invoices (status);

alter table public.cukcuk_invoices enable row level security;
drop policy if exists "cukcuk invoices read" on public.cukcuk_invoices;
create policy "cukcuk invoices read" on public.cukcuk_invoices for select to authenticated using (true);
revoke all on public.cukcuk_invoices from anon, public, authenticated;
grant select on public.cukcuk_invoices to authenticated;        -- chỉ RPC bên dưới được ghi
grant select, insert, update, delete on public.cukcuk_invoices to service_role;

-- Nhóm bán của đơn cũ / đơn tạo tay (không có order_items.channel).
create or replace function public.sales_channel(p_name text, p_group text, p_category text)
returns text language sql immutable set search_path = public as $$
  select case
    when p_name ~* '(take\s?a?way|mang về)' then 'takeaway'
    when p_name ~* 'omakase' then 'omakase'
    when coalesce(p_group, '') || ' ' || coalesce(p_category, '') ~* '(uống|rượu|drink|beverage)' then 'drink'
    else 'alacarte' end;
$$;

-- Trạng thái lần đồng bộ gần nhất, lưu ở app_settings.cukcuk_sync.
create or replace function public.cukcuk_sync_state(p_patch jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if p_patch is not null then
    if not public.is_manager() then raise exception 'PERMISSION_DENIED: cukcuk_sync_state'; end if;
    insert into public.app_settings (key, value) values ('cukcuk_sync', p_patch)
    on conflict (key) do update set value = public.app_settings.value || excluded.value;
  end if;
  select value into v from public.app_settings where key = 'cukcuk_sync';
  return coalesce(v, '{}'::jsonb);
end $$;

-- Trong danh sách [{ref_id, signature}], trả về hóa đơn mới / đã đổi / lỗi lần trước. Lỗi cũ xếp cuối để không chặn đơn mới.
create or replace function public.cukcuk_pending(p_heads jsonb)
returns setof text language sql stable security definer set search_path = public as $$
  select h ->> 'ref_id'
    from jsonb_array_elements(p_heads) with ordinality as t(h, n)
    left join public.cukcuk_invoices c on c.ref_id = h ->> 'ref_id'
   where c.ref_id is null or c.signature <> h ->> 'signature' or c.status = 'error'
   order by coalesce(c.status = 'error' and c.signature = h ->> 'signature', false), n;
$$;

-- Ghi một hóa đơn. Trả về created | updated | cancelled | linked | unchanged.
create or replace function public.sync_cukcuk_invoice(p jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_ref    text := nullif(p ->> 'ref_id', '');
  v_no     text := coalesce(p ->> 'ref_no', '');
  v_old    public.cukcuk_invoices%rowtype;
  v_had    boolean;
  v_order  public.orders%rowtype;
  v_live   boolean := false;
  v_new    uuid;
  v_item   jsonb;
  v_mi     uuid;
  v_code   text;
  v_name   text;
  v_sub    numeric(14,2);
  v_neg    jsonb;
  v_disc   numeric(14,2) := round(coalesce((p ->> 'discount')::numeric, 0), 2);
begin
  if not public.is_manager() then raise exception 'PERMISSION_DENIED: sync_cukcuk_invoice'; end if;
  if v_ref is null then raise exception 'INVALID_RANGE: thiếu ref_id'; end if;
  perform pg_advisory_xact_lock(hashtext('cukcuk'), hashtext(v_ref));

  select * into v_old from public.cukcuk_invoices where ref_id = v_ref;
  v_had := found;
  if v_had and v_old.status <> 'error' and v_old.signature = p ->> 'signature' then return 'unchanged'; end if;

  if v_had and v_old.order_id is not null then
    select * into v_order from public.orders where id = v_old.order_id for update;
    v_live := found and v_order.status = 'completed';
    -- Người dùng đã tự hủy / xóa đơn này trong ERP: tôn trọng, không tạo lại.
    if found and not v_live and v_old.status in ('synced', 'linked') then
      update public.cukcuk_invoices set signature = p ->> 'signature', synced_at = now() where ref_id = v_ref;
      return 'unchanged';
    end if;
  elsif v_no <> '' then
    -- Đã nhập từ file Excel trước đây: nối vào đơn đó, không tạo thêm.
    select * into v_order from public.orders o
     where o.note ilike '%[MISA: ' || replace(replace(v_no, '%', '\%'), '_', '\_') || ']%'
       and o.note not ilike '%[DELETED%' and o.order_number not ilike '%-RESTORED-OLD-%'
       and not exists (select 1 from public.cukcuk_invoices c where c.order_id = o.id)
     order by o.created_at desc limit 1;
    if found then
      if (p ->> 'cancelled')::boolean and v_order.status = 'completed' then
        perform public.cancel_order(v_order.id);
      end if;
      insert into public.cukcuk_invoices (ref_id, ref_no, order_id, signature, status, total_amount)
      values (v_ref, v_no, v_order.id, p ->> 'signature', case when (p ->> 'cancelled')::boolean then 'cancelled' else 'linked' end, coalesce((p ->> 'total')::numeric, 0))
      on conflict (ref_id) do update set order_id = excluded.order_id, signature = excluded.signature, status = excluded.status, total_amount = excluded.total_amount, last_error = null, synced_at = now();
      return case when (p ->> 'cancelled')::boolean then 'cancelled' else 'linked' end;
    end if;
  end if;

  if v_live then
    perform public.cancel_order(v_old.order_id);   -- hoàn kho đơn cũ
    if not coalesce((p ->> 'cancelled')::boolean, false) then
      -- '-RESTORED-OLD-' là quy ước sẵn có để ẩn đơn đã được thay.
      update public.orders set order_number = order_number || '-RESTORED-OLD-' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint where id = v_old.order_id;
    end if;
  end if;

  if not coalesce((p ->> 'cancelled')::boolean, false) then
    if jsonb_array_length(coalesce(p -> 'items', '[]'::jsonb)) = 0 then
      raise exception 'ORDER_ITEMS_REQUIRED: hóa đơn % không có món', v_no;
    end if;
    -- Hàng đã bán thật nên không chặn vì thiếu tồn: cho phép âm kho chỉ trong giao dịch này.
    select value into v_neg from public.app_settings where key = 'allow_negative_stock' for update;
    insert into public.app_settings (key, value) values ('allow_negative_stock', 'true') on conflict (key) do update set value = 'true';

    insert into public.orders (order_date, status, table_number, discount, payment_method, note)
    values ((p ->> 'order_date')::timestamptz, 'completed', nullif(p ->> 'table_number', ''), v_disc,
            coalesce(nullif(p ->> 'payment_method', ''), 'cash')::public.payment_method,
            '[MISA: ' || v_no || '] VAT: ' || coalesce(p ->> 'tax', '0') || ' · CukCuk API')
    returning id into v_new;

    for v_item in select * from jsonb_array_elements(p -> 'items') loop
      v_name := coalesce(nullif(btrim(v_item ->> 'name'), ''), 'Món không tên');
      v_code := nullif(btrim(v_item ->> 'code'), '');
      v_mi := null;
      select id into v_mi from public.menu_items where lower(btrim(name)) = lower(v_name) order by is_active desc, created_at limit 1;
      if v_mi is null and v_code is not null then select id into v_mi from public.menu_items where lower(code) = lower(v_code); end if;
      if v_mi is null then
        insert into public.menu_items (code, name, category, item_group, selling_price, tax_percent, description)
        values (v_code, v_name, v_item ->> 'category', v_item ->> 'item_group', greatest(0, (v_item ->> 'unit_price')::numeric),
                coalesce((v_item ->> 'tax_percent')::numeric, 0), 'ĐVT: ' || coalesce(v_item ->> 'unit', 'Phần') || ' · Tự động thêm từ CukCuk API')
        returning id into v_mi;
      end if;
      insert into public.order_items (order_id, menu_item_id, menu_item_name, quantity, unit_price, channel, tax_amount)
      values (v_new, v_mi, v_name, (v_item ->> 'quantity')::numeric, (v_item ->> 'unit_price')::numeric, v_item ->> 'channel', coalesce((v_item ->> 'tax')::numeric, 0));
    end loop;

    select subtotal into v_sub from public.orders where id = v_new;
    if v_disc > v_sub then raise exception 'DISCOUNT_EXCEEDS_SUBTOTAL: % > %', v_disc, v_sub; end if;
    if v_neg is null then delete from public.app_settings where key = 'allow_negative_stock';
    else update public.app_settings set value = v_neg where key = 'allow_negative_stock'; end if;
  end if;

  insert into public.cukcuk_invoices (ref_id, ref_no, order_id, signature, status, total_amount)
  values (v_ref, v_no, coalesce(v_new, v_old.order_id), p ->> 'signature', case when v_new is null then 'cancelled' else 'synced' end, coalesce((p ->> 'total')::numeric, 0))
  on conflict (ref_id) do update set ref_no = excluded.ref_no, order_id = excluded.order_id, signature = excluded.signature, status = excluded.status, total_amount = excluded.total_amount, last_error = null, synced_at = now();
  return case when v_new is null then 'cancelled' when v_live then 'updated' else 'created' end;
end $$;

-- Ghi cả lô; một hóa đơn lỗi không làm hỏng các hóa đơn khác.
create or replace function public.sync_cukcuk_invoices(p_invoices jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb; r text; v_count jsonb := '{}'; v_err jsonb := '[]';
begin
  if not public.is_manager() then raise exception 'PERMISSION_DENIED: sync_cukcuk_invoices'; end if;
  for v in select * from jsonb_array_elements(p_invoices) loop
    begin
      r := public.sync_cukcuk_invoice(v);
    exception when others then
      r := 'error';
      v_err := v_err || jsonb_build_object('ref_no', v ->> 'ref_no', 'message', sqlerrm);
      insert into public.cukcuk_invoices (ref_id, ref_no, signature, status, total_amount, last_error)
      values (v ->> 'ref_id', v ->> 'ref_no', coalesce(v ->> 'signature', ''), 'error', 0, sqlerrm)
      on conflict (ref_id) do update set status = 'error', signature = excluded.signature, last_error = excluded.last_error, synced_at = now();
    end;
    v_count := jsonb_set(v_count, array[r], to_jsonb(coalesce((v_count ->> r)::int, 0) + 1));
  end loop;
  return jsonb_build_object('counts', v_count, 'errors', v_err);
end $$;

-- Doanh thu theo ngày và nhóm bán. net: chưa thuế, đã trừ giảm giá. costed_net: phần doanh thu của món đã có giá vốn.
create or replace function public.get_sales_by_channel(p_start date, p_end date)
returns table (sale_date date, channel text, gross numeric, net numeric, cogs numeric, costed_net numeric)
language sql stable set search_path = public as $$
  with l as (
    select public.to_local_date(o.order_date) as d,
           coalesce(oi.channel, public.sales_channel(oi.menu_item_name, mi.item_group, mi.category)) as ch,
           oi.line_total * case when o.subtotal > 0 then o.total_amount / o.subtotal else 0 end as net,
           case when sum(oi.tax_amount) over w > 0 then oi.tax_amount
                when o.subtotal > 0 then coalesce(substring(o.note from 'VAT:\s*(\d+(?:\.\d+)?)')::numeric, 0) * oi.line_total / o.subtotal
                else 0 end as tax,
           oi.cogs_amount as cogs
      from public.orders o
      join public.order_items oi on oi.order_id = o.id
      join public.menu_items mi on mi.id = oi.menu_item_id
     where o.status = 'completed'
       and o.order_date >= public.local_day_start(p_start) and o.order_date < public.local_day_start(p_end + 1)
    window w as (partition by o.id)
  )
  select d, ch, round(sum(net + tax), 2), round(sum(net), 2), round(sum(cogs), 2), round(coalesce(sum(net) filter (where cogs > 0), 0), 2)
    from l group by d, ch order by d, ch;
$$;

do $$
declare f text;
begin
  foreach f in array array['sales_channel(text,text,text)', 'cukcuk_sync_state(jsonb)', 'cukcuk_pending(jsonb)', 'sync_cukcuk_invoice(jsonb)', 'sync_cukcuk_invoices(jsonb)', 'get_sales_by_channel(date,date)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated, service_role';
  end loop;
end $$;
