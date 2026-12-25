# Worker của ERP

`worker.ts` chạy trang ERP (Next.js qua OpenNext) và lịch lấy hóa đơn CukCuk mỗi 30 phút.
Cấu hình ở `wrangler.jsonc`. Cách cài: `docs/SETUP.md`.

Mỗi lượt lấy tối đa 25 hóa đơn, nên lần đầu cần vài giờ để đủ một tháng. Xem lần chạy: `npx wrangler tail`.
