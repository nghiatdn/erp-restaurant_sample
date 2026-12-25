# Đồng bộ CukCuk tự động bằng Cloudflare

Cứ 30 phút, Worker lấy hóa đơn mới, sửa hoặc hủy từ CukCuk và ghi vào Supabase của ERP.

## Chuẩn bị
1. Trên Supabase, mở **SQL Editor** và chạy `supabase/migrations/20261225000000_cukcuk_sync.sql`.
2. Lấy **AppID, Domain, Secret Key** trong trang quản lý CukCuk (phần kết nối API), hoặc hỏi MISA.

## Đưa lên Cloudflare
Chạy trong thư mục `cloudflare/`:
```bash
npx wrangler login
npx wrangler deploy
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put CUKCUK_APPID
npx wrangler secret put CUKCUK_DOMAIN
npx wrangler secret put CUKCUK_SECRET
```
Không ghi các khóa này vào mã nguồn hoặc gửi qua chat.

Muốn lấy từ ngày khác, sửa `CUKCUK_START_DATE` trong `wrangler.toml` **trước lần chạy đầu tiên**.

## Kiểm tra
- Xem lần chạy: `npx wrangler tail`, hoặc mục Logs của Worker trên Cloudflare.
- Trong ERP: **Báo cáo tài chính → Doanh thu theo nhóm** hiện giờ cập nhật và lỗi nếu có.
- Mỗi lượt lấy tối đa 25 hóa đơn, nên lần đầu cần vài giờ để lấy đủ một tháng.
- Đối chiếu tổng của 1–2 ngày với báo cáo CukCuk trước khi dùng số.
