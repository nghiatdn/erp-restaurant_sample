#!/usr/bin/env bash
# Gom migrations thành supabase/setup.sql để dán một lần vào SQL Editor của Supabase MỚI.
# Bỏ file tạo superadmin vì mật khẩu của nó nằm công khai trong mã nguồn.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=supabase/setup.sql
{
  echo "-- FILE TỰ SINH bằng: npm run db:setup-file. Không sửa tay."
  echo "-- Chỉ chạy MỘT LẦN trên project Supabase mới, chưa có dữ liệu. Không tạo dữ liệu mẫu hay tài khoản."
  for f in supabase/migrations/*.sql; do
    case "$f" in *create_superadmin*) continue ;; esac
    printf '\n-- >>> %s\n' "$(basename "$f")"
    cat "$f"
  done
  printf '\n-- >>> Cấu hình ban đầu\n'
  echo "update public.app_settings set value = '\"Miyako\"'::jsonb where key = 'restaurant_name';"
  sed -n '/^insert into public.expense_categories/,/;$/p' supabase/clean.sql
} > "$OUT"
echo "Đã tạo $OUT"
