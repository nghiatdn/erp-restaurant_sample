# Quản lý Miyako: Cloudflare Worker + D1

Doanh thu 4 nhóm, cost, tồn kho, nhập hàng, đếm kho, loss và định lượng. Tự lấy hóa đơn CukCuk mỗi 30 phút. Không cần Supabase.

## Cài đặt
1. Cloudflare → **Workers & Pages → Create → nối GitHub**, chọn repo này, nhánh `miyako-d1`. Tên Worker: `miyako`. Deploy command: `npx wrangler deploy`. Không cần build command.
2. Lần deploy đầu tự tạo cơ sở dữ liệu D1 `miyako`. Nếu không tự tạo: tạo D1 tên `miyako` rồi gắn vào Worker với tên biến `DB`.
3. **Settings → Variables and Secrets**, thêm dạng Secret:
   - `PAGE_PASSWORD`: mật khẩu chủ, xem tất cả
   - `KITCHEN_PASSWORD`: mật khẩu bếp, chỉ nhập hàng, đếm kho và xem tồn, không thấy tiền
   - `CUKCUK_APPID`, `CUKCUK_DOMAIN`, `CUKCUK_SECRET`: lấy từ CukCuk hoặc MISA
4. Mở trang, vào **Định lượng**, nạp file `du-lieu-miyako.json` một lần.

Không đưa khóa, mật khẩu hay file `du-lieu-miyako.json` (có giá cost) lên GitHub.

## Sửa mã
Sửa `src.js` và `page.html`, chạy `python3 build.py` để tạo `worker.js`, rồi `node test.mjs` (cần `npm i miniflare` và file dữ liệu).
