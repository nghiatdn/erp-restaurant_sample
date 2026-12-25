import { createClient } from "@/lib/supabase/server";
import type { CukcukSyncState, SalesChannelRow } from "@/types/cukcuk";

/** Doanh thu, giá vốn theo ngày và nhóm bán trong khoảng ngày (gồm hai đầu). */
export async function getSalesByChannel(from: string, to: string): Promise<SalesChannelRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_sales_by_channel", { p_start: from, p_end: to });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    sale_date: r.sale_date,
    channel: r.channel as SalesChannelRow["channel"],
    gross: Number(r.gross),
    net: Number(r.net),
    cogs: Number(r.cogs),
    costed_net: Number(r.costed_net),
  }));
}

export async function getCukcukSyncState(): Promise<CukcukSyncState> {
  const supabase = await createClient();
  const [{ data }, { count }] = await Promise.all([
    supabase.from("app_settings").select("value").eq("key", "cukcuk_sync").maybeSingle(),
    supabase.from("cukcuk_invoices").select("ref_id", { count: "exact", head: true }).eq("status", "error"),
  ]);
  const v = data?.value;
  const state = v && typeof v === "object" && !Array.isArray(v) ? v : {};
  return {
    lastOk: typeof state.last_ok === "string" ? state.last_ok : null,
    error: typeof state.error === "string" && state.error ? state.error : null,
    more: state.more === true,
    failedInvoices: count ?? 0,
  };
}
