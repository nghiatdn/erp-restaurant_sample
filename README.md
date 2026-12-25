# Quản lý Miyako

ERP nhà hàng chạy hoàn toàn trên Cloudflare: Worker + D1, giao diện React. Không dùng Supabase.

- `worker/`: máy chủ. `lib.js` khai báo bảng, `cukcuk.js` lấy hóa đơn, `calc.js` tính kho và lãi lỗ, `buy.js` mua hàng và công nợ, `people.js` nhân sự và chi phí, `kitchen.js` kho và món, `report.js` báo cáo và Telegram, `ai.js` đọc hóa đơn và hỏi đáp.
- `web/`: mã giao diện. Sửa xong chạy `cd web && npm install && npx vite build`, kết quả ghi vào `public/` và phải commit cùng.
- `public/`: giao diện đã dựng.

## Triển khai
Đẩy lên nhánh `miyako-d1` là Cloudflare tự triển khai (`npx wrangler deploy`). Secret đặt trên Cloudflare: `PAGE_PASSWORD` (chủ), `KITCHEN_PASSWORD` (bếp, không bắt buộc), `CUKCUK_APPID`, `CUKCUK_DOMAIN`, `CUKCUK_SECRET`. Mã Telegram và khóa AI nhập trong mục Cài đặt, lưu ở D1 và không hiện lại.

## Quy tắc
- D1 đang giữ dữ liệu thật: chỉ thêm bảng, thêm cột rồi tăng `VERSION` trong `lib.js`. Không xóa, không đổi tên.
- Gói miễn phí giới hạn 50 truy vấn mỗi lượt gọi. Ghi nhiều dòng thì dùng `json_each`.
- Repo công khai: không commit giá nhập, cost, khóa.
