"use server";

import { revalidatePath } from "next/cache";
import { requireAuth } from "@/lib/auth";
import { syncCukcuk, type CukcukSyncResult } from "@/lib/cukcuk/sync";
import { createClient } from "@/lib/supabase/server";
import { fail, ok, type ActionResult } from "@/types/actions";
import { parseDbError } from "@/types/restaurant";

/** Lấy ngay hóa đơn mới từ CukCuk (việc chạy định kỳ do Cloudflare Worker trong thư mục cloudflare/ lo). */
export async function syncCukcukAction(): Promise<ActionResult<CukcukSyncResult>> {
  const { authorized } = await requireAuth(["owner", "manager"]);
  if (!authorized) return fail("Chỉ Chủ hoặc Quản lý được đồng bộ CukCuk.");

  const { CUKCUK_APPID, CUKCUK_DOMAIN, CUKCUK_SECRET, CUKCUK_START_DATE } = process.env;
  if (!CUKCUK_APPID || !CUKCUK_DOMAIN || !CUKCUK_SECRET) {
    return fail("Máy chủ ERP chưa có khóa CukCuk (CUKCUK_APPID, CUKCUK_DOMAIN, CUKCUK_SECRET).");
  }

  const supabase = await createClient();
  // Tên RPC là chuỗi động nên cần kiểu gọi tổng quát thay cho kiểu sinh từ schema.
  const rpc = supabase.rpc.bind(supabase) as unknown as (
    fn: string,
    args: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;

  try {
    const result = await syncCukcuk(
      { appId: CUKCUK_APPID, domain: CUKCUK_DOMAIN, secret: CUKCUK_SECRET, startDate: CUKCUK_START_DATE },
      async (fn, args) => {
        const { data, error } = await rpc(fn, args);
        if (error) throw new Error(parseDbError(error));
        return data;
      }
    );
    for (const path of ["/orders", "/dashboard", "/inventory", "/inventory/transactions", "/menu", "/menu/engineering", "/reports/channels", "/reports/daily", "/reports/pnl"]) {
      revalidatePath(path);
    }
    return ok({ ...result, errors: result.errors.map((e) => ({ ...e, message: parseDbError(e.message) })) });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Không đồng bộ được CukCuk.");
  }
}
