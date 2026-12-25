-- 06_cukcuk_sync.sql — đồng bộ hóa đơn CukCuk: giá thật, chống trùng, sửa / hủy, lỗi từng hóa đơn, doanh thu theo nhóm.
begin;
create function pg_temp.chk(p_name text, p_expected text, p_actual text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then raise exception 'FAIL %: expected % got %', p_name, p_expected, p_actual; end if;
  raise notice 'PASS %', p_name;
end $$;
create function pg_temp.inv(p_ref text, p_no text, p_sig text, p_qty numeric, p_price numeric, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('ref_id', p_ref, 'ref_no', p_no, 'signature', p_sig, 'cancelled', false, 'order_date', '2031-01-05T12:30:00Z', 'table_number', 'A1',
    'payment_method', 'cash', 'discount', 0, 'tax', round(p_qty * p_price * 0.05), 'total', round(p_qty * p_price * 1.05),
    'items', jsonb_build_array(jsonb_build_object('code', 'T06-M', 'name', 'Test 06 TakeAway', 'unit', 'Gram', 'quantity', p_qty, 'unit_price', p_price,
      'tax', round(p_qty * p_price * 0.05), 'tax_percent', 5, 'category', 'Takeaway', 'item_group', 'Món ăn', 'channel', 'takeaway'))) || p_extra;
$$;
do $$
declare v_x uuid; v_m uuid; v_sup uuid; r jsonb; o record;
begin
  insert into suppliers (code, name) values ('T06-S', 'NCC 06') returning id into v_sup;
  insert into ingredients (code, name, base_unit, import_unit, conversion_factor) values ('T06-X', 'Test 06 X', 'g', 'kg', 1000) returning id into v_x;
  perform create_purchase_order(v_sup, current_date, null, null, null, jsonb_build_array(jsonb_build_object('ingredient_id', v_x, 'quantity', 1, 'unit_price', 500000)));
  insert into menu_items (code, name, selling_price) values ('T06-M', 'Test 06 TakeAway', 999) returning id into v_m;
  insert into recipes (menu_item_id, ingredient_id, quantity) values (v_m, v_x, 1);

  -- Bán 1.500 g khi kho chỉ có 1.000 g: vẫn ghi nhận, kho âm 500, cấu hình không đổi.
  r := sync_cukcuk_invoices(jsonb_build_array(pg_temp.inv('t06-1', 'T06/001', 's1', 1500, 1000)));
  perform pg_temp.chk('created', '{"created": 1}', r ->> 'counts');
  select * into o from orders where id = (select order_id from cukcuk_invoices where ref_id = 't06-1');
  perform pg_temp.chk('actual_price', '1500000.00', o.total_amount::text);
  perform pg_temp.chk('cogs', '750000.00', o.total_cogs::text);
  perform pg_temp.chk('negative_stock', '-500.000', (select current_stock::text from ingredients where id = v_x));
  perform pg_temp.chk('setting_restored', 'false', (select value::text from app_settings where key = 'allow_negative_stock'));

  -- Chạy lại: không trùng.
  perform pg_temp.chk('pending_none', '0', (select count(*)::text from cukcuk_pending('[{"ref_id":"t06-1","signature":"s1"}]')));
  r := sync_cukcuk_invoices(jsonb_build_array(pg_temp.inv('t06-1', 'T06/001', 's1', 1500, 1000)));
  perform pg_temp.chk('unchanged', '{"unchanged": 1}', r ->> 'counts');

  -- Hóa đơn sửa: đơn cũ hủy + hoàn kho, đơn mới thay thế.
  perform pg_temp.chk('pending_changed', '1', (select count(*)::text from cukcuk_pending('[{"ref_id":"t06-1","signature":"s2"}]')));
  r := sync_cukcuk_invoices(jsonb_build_array(pg_temp.inv('t06-1', 'T06/001', 's2', 400, 1000)));
  perform pg_temp.chk('updated', '{"updated": 1}', r ->> 'counts');
  perform pg_temp.chk('stock_after_update', '600.000', (select current_stock::text from ingredients where id = v_x));
  perform pg_temp.chk('one_live', '1', (select count(*)::text from orders where note like '[MISA: T06/001]%' and status = 'completed'));

  -- Doanh thu theo nhóm: gồm thuế 420.000, chưa thuế 400.000, giá vốn 200.000.
  perform pg_temp.chk('by_channel', '2031-01-05 takeaway 420000.00 400000.00 200000.00 400000.00',
    (select concat_ws(' ', sale_date, channel, gross, net, cogs, costed_net) from get_sales_by_channel('2031-01-05', '2031-01-05')));

  -- Một hóa đơn lỗi không chặn hóa đơn khác; lần sau được thử lại.
  r := sync_cukcuk_invoices(jsonb_build_array(pg_temp.inv('t06-bad', 'T06/002', 's1', 1, 1, '{"items": []}'), pg_temp.inv('t06-3', 'T06/003', 's1', 1, 1000)));
  perform pg_temp.chk('partial', '{"error": 1, "created": 1}', r ->> 'counts');
  perform pg_temp.chk('retry', '1', (select count(*)::text from cukcuk_pending('[{"ref_id":"t06-bad","signature":"s1"}]')));

  -- Hủy bên CukCuk: hủy đơn ERP, hoàn kho.
  r := sync_cukcuk_invoices('[{"ref_id":"t06-1","ref_no":"T06/001","signature":"s3","cancelled":true,"total":0}]');
  perform pg_temp.chk('cancelled', '{"cancelled": 1}', r ->> 'counts');
  perform pg_temp.chk('stock_after_cancel', '999.000', (select current_stock::text from ingredients where id = v_x));

  -- Đơn đã nhập từ file Excel trước đó: nối vào, không tạo thêm.
  perform create_order(jsonb_build_array(jsonb_build_object('menu_item_id', v_m, 'quantity', 1)), '2031-01-06T05:00:00Z', null, 0, 'cash', '[MISA: T06/009] VAT: 80');
  r := sync_cukcuk_invoices(jsonb_build_array(pg_temp.inv('t06-9', 'T06/009', 's1', 1, 999)));
  perform pg_temp.chk('linked', '{"linked": 1}', r ->> 'counts');
  perform pg_temp.chk('legacy_tax', '1079.00', (select gross::text from get_sales_by_channel('2031-01-06', '2031-01-06')));

  -- Món chưa có trong thực đơn được tạo tự động.
  r := sync_cukcuk_invoices(jsonb_build_array(pg_temp.inv('t06-10', 'T06/010', 's1', 1, 5000, '{"items":[{"code":"T06-NEW","name":"Món mới 06","unit":"Phần","quantity":1,"unit_price":5000,"tax":0,"channel":"alacarte"}]}')));
  perform pg_temp.chk('auto_item', '5000.00', (select selling_price::text from menu_items where code = 'T06-NEW'));
end $$;

-- Nhân viên không được đồng bộ, không ghi thẳng vào bảng.
insert into auth.users (id, email) values ('06000000-0000-4000-8000-000000000001', 't06-staff@test.local');
insert into profiles (id, full_name, role) values ('06000000-0000-4000-8000-000000000001', 'T06', 'staff') on conflict (id) do update set role = 'staff';
select set_config('request.jwt.claim.sub', '06000000-0000-4000-8000-000000000001', true), set_config('request.jwt.claims', '{"sub":"06000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
do $$
begin
  begin perform sync_cukcuk_invoices('[]'); raise exception 'FAIL staff_sync';
  exception when others then if sqlerrm not like 'PERMISSION_DENIED%' then raise; end if; end;
  begin insert into cukcuk_invoices (ref_id, signature, status) values ('x', 'x', 'synced'); raise exception 'FAIL staff_write';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS staff_denied';
end $$;
rollback;
