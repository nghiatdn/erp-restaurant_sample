# Cài đặt ERP: Supabase + Cloudflare

Supabase giữ dữ liệu và đăng nhập. Cloudflare chạy trang ERP và lấy hóa đơn CukCuk mỗi 30 phút.

> Không ghi khóa hay mật khẩu vào mã nguồn, không gửi qua chat.

## 1. Supabase
1. Tạo project mới, vùng Singapore. Tự đặt và lưu mật khẩu database.
2. **SQL Editor** → dán toàn bộ `supabase/setup.sql` → Run. Chỉ chạy một lần trên project mới.
3. **Authentication → Sign In / Providers**: tắt cho phép người dùng mới tự đăng ký.
   Bắt buộc: ai tự đăng ký được sẽ có tài khoản nhân viên và đọc được dữ liệu.
4. **Authentication → Users → Add user**: tạo tài khoản chủ bằng email của bạn, chọn tự xác nhận email.
5. **SQL Editor**, thay email rồi chạy:
   ```sql
   update public.profiles set role = 'owner', full_name = 'Chủ quán'
   where id = (select id from auth.users where email = 'EMAIL_CUA_BAN');
   ```
6. Ở phần API của project, lấy Project URL, khóa công khai (anon / publishable) và khóa bí mật (service_role / secret).

Không chạy `seed.sql`, `clean.sql` hoặc `20260914010000_create_superadmin.sql` trên hệ thống thật: chúng tạo tài khoản có mật khẩu công khai trong mã nguồn.

## 2. Cloudflare
1. **Workers & Pages → Create → nối GitHub**, chọn repo này. Tên Worker phải là `miyako-erp`.
2. Build command: `npm run cf:build`. Deploy command: `npx wrangler deploy`.
3. Biến khi build: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
4. Sau lần deploy đầu, **Settings → Variables and Secrets**, thêm dạng Secret:

| Tên | Lấy ở đâu |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase, Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase, khóa công khai |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase, khóa bí mật |
| `CUKCUK_APPID`, `CUKCUK_DOMAIN`, `CUKCUK_SECRET` | Trang quản lý CukCuk hoặc MISA |

Lịch 30 phút có sẵn trong `wrangler.jsonc`. Muốn lấy hóa đơn từ ngày khác, sửa `CUKCUK_START_DATE` trước lần chạy đầu tiên.

## 3. Kiểm tra
- Mở địa chỉ `workers.dev`, đăng nhập bằng tài khoản chủ.
- **Báo cáo tài chính → Doanh thu theo nhóm**: xem giờ cập nhật và lỗi nếu có.
- So tổng 1–2 ngày với CukCuk trước khi dùng số.
- Nếu trang báo vượt giới hạn CPU thì cần gói Workers Paid.
