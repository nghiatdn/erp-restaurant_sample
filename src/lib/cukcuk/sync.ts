/**
 * Đồng bộ hóa đơn từ MISA CukCuk Open API về ERP.
 * Dùng chung cho nút "Đồng bộ CukCuk" (server action) và Cloudflare Worker chạy theo giờ,
 * nên file này không phụ thuộc Next.js hay Node.
 * Tài liệu API: https://graphapi.cukcuk.vn/document/api/index.html
 */
const API = "https://graphapi.cukcuk.vn";
/** Giữ tổng số lần gọi ra ngoài dưới 50 mỗi lượt (giới hạn gói miễn phí của Cloudflare Workers). */
const MAX_PAGES = 3;
const MAX_DETAIL = 25;
const DAY_MS = 86_400_000;

type Row = Record<string, unknown>;
export type SalesChannel = "omakase" | "takeaway" | "alacarte" | "drink";

export interface CukcukConfig {
  appId: string;
  domain: string;
  secret: string;
  /** Lấy hóa đơn từ ngày này (YYYY-MM-DD). Bỏ trống = đầu tháng hiện tại. */
  startDate?: string;
}
export type RpcCall = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

export interface CukcukSyncResult {
  counts: Partial<Record<"created" | "updated" | "cancelled" | "linked" | "unchanged" | "error", number>>;
  errors: { ref_no: string; message: string }[];
  /** Còn hóa đơn chưa lấy, lượt sau sẽ lấy tiếp. */
  more: boolean;
}

interface InvoiceItem {
  code: string;
  name: string;
  unit: string;
  quantity: number;
  unit_price: number;
  tax: number;
  tax_percent: number;
  category: string;
  item_group: string;
  channel: SalesChannel;
}

const ERRORS: Record<number, string> = {
  1: "Tham số gửi CukCuk không hợp lệ.",
  2: "Sai Domain (mã nhà hàng) CukCuk.",
  3: "Sai AppID CukCuk.",
  4: "Sai Secret Key CukCuk hoặc chữ ký đã hết hạn.",
  7: "Kết nối API trên CukCuk đang tắt. Hãy bật lại trong trang quản lý CukCuk.",
  102: "CukCuk đang xử lý yêu cầu trước. Hãy thử lại sau ít phút.",
};
const DRINK_NAME =
  /^(sapporo|tiger|coca|dassai|kurokirishima|hakkaisan|umeshyu|kaku|atsukan|soju|kombucha|lemonsawa|yuzu sake|soda|water|trà |nước |rượu |phí rượu|bia )/i;
const OMAKASE_CODES = new Set(["om2", "om3", "omm", "comka", "djkj"]);

const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v).trim());
const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
/** CukCuk trả tên trường không thống nhất chữ hoa/thường. */
const lower = (o: unknown): Row =>
  Object.fromEntries(Object.entries((o ?? {}) as Row).map(([k, v]) => [k.toLowerCase(), v]));
const list = (v: unknown): Row[] => (Array.isArray(v) ? v.map(lower) : []);

/** Tài liệu CukCuk không ghi múi giờ: thiếu đuôi múi giờ thì hiểu là giờ Việt Nam. */
export function toVietnamInstant(value: unknown): string {
  const s = str(value);
  return new Date(/(Z|[+-]\d\d:?\d\d)$/i.test(s) ? s : `${s}+07:00`).toISOString();
}

export function classifyChannel(orderType: number, item: Row): SalesChannel {
  const name = str(item.itemname);
  if (orderType === 2 || orderType === 3 || /take ?a?way|mang về/i.test(name)) return "takeaway";
  if (/omakase/i.test(name) || OMAKASE_CODES.has(str(item.itemcode).toLowerCase())) return "omakase";
  if ([5, 6, 10].includes(num(item.inventoryitemtype)) || DRINK_NAME.test(name)) return "drink";
  return "alacarte";
}

const DEFAULT_TAX: Record<SalesChannel, number> = { takeaway: 5, omakase: 8, alacarte: 8, drink: 10 };

/** Đổi hóa đơn CukCuk thành đơn ERP sao cho: tổng món − giảm giá + thuế = tổng tiền trên hóa đơn. */
export function toErpInvoice(head: Row, detail: Row, signature: string) {
  const total = round2(num(head.totalamount));
  const orderType = num(head.ordertype);
  const items: InvoiceItem[] = [];
  for (const d of list(detail.sainvoicedetails)) {
    const quantity = round2(num(d.quantity));
    if (num(d.refdetailtype) === 4 || quantity <= 0) continue;
    const channel = classifyChannel(orderType, d);
    const net = Math.max(0, num(d.amount) - num(d.promotionamount));
    const percent = d.taxrate != null ? num(d.taxrate) : DEFAULT_TAX[channel];
    items.push({
      code: str(d.itemcode),
      name: str(d.itemname),
      unit: str(d.unitname),
      quantity,
      unit_price: round2(num(d.amount) / quantity),
      tax: d.taxamount != null ? num(d.taxamount) : (net * percent) / 100,
      tax_percent: percent,
      category: channel === "drink" ? "Đồ uống" : channel === "omakase" ? "Omakase" : channel === "takeaway" ? "Takeaway" : "Món ăn",
      item_group: channel === "drink" ? "Đồ uống" : "Món ăn",
      channel,
    });
  }
  const lineTax = items.reduce((s, i) => s + i.tax, 0);
  const tax = round2(num(head.vatamount) > 0 ? num(head.vatamount) : lineTax);
  const scale = lineTax > 0 ? tax / lineTax : 0;
  for (const i of items) i.tax = Math.max(0, round2(i.tax * scale));
  const subtotal = round2(items.reduce((s, i) => s + round2(i.quantity * i.unit_price), 0));
  const gap = round2(subtotal + tax - total);
  if (gap < 0 && items.length > 0) {
    // Hóa đơn cao hơn tiền món + thuế: phí phục vụ, phí giao hàng...
    items.push({ code: "CUKCUK-PHI", name: "Phụ phí CukCuk", unit: "Lần", quantity: 1, unit_price: -gap, tax: 0, tax_percent: 0, category: "Phụ phí", item_group: "Phụ phí", channel: orderType === 2 || orderType === 3 ? "takeaway" : "alacarte" });
  }
  const pay = list(detail.sainvoicepayments)[0];
  const payName = str(pay?.paymentname);
  return {
    ref_id: str(head.refid),
    ref_no: str(head.refno),
    signature,
    cancelled: false,
    order_date: toVietnamInstant(head.refdate),
    table_number: str(head.tablename),
    payment_method: payName && !/tiền mặt|cash/i.test(payName) ? "bank_transfer" : "cash",
    discount: Math.max(0, gap),
    tax,
    total,
    items,
  };
}

async function call(url: string, init: RequestInit): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, init);
    let body: Row;
    try {
      body = lower(JSON.parse(await res.text()));
    } catch {
      throw new Error(`CukCuk trả về HTTP ${res.status}, không đọc được dữ liệu.`);
    }
    if (res.ok && body.success === true) return body.data;
    const code = num(body.errortype);
    if (code === 102 && attempt < 2) {
      await new Promise((r) => setTimeout(r, 1500));
      continue;
    }
    throw new Error(ERRORS[code] ?? `CukCuk báo lỗi ${code || res.status}. ${str(body.errormessage)}`.trim());
  }
}

async function login(cfg: CukcukConfig): Promise<Record<string, string>> {
  // CukCuk yêu cầu ký đúng chuỗi JSON có khóa theo thứ tự AppID, Domain, LoginTime.
  const payload = { AppID: cfg.appId.trim(), Domain: cfg.domain.trim(), LoginTime: new Date().toISOString() };
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(cfg.secret.trim()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(JSON.stringify(payload))));
  const SignatureInfo = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  const data = lower(
    await call(`${API}/api/Account/Login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, SignatureInfo }),
    })
  );
  return {
    Authorization: `Bearer ${str(data.accesstoken)}`,
    CompanyCode: str(data.companycode),
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

export async function syncCukcuk(cfg: CukcukConfig, rpc: RpcCall): Promise<CukcukSyncResult> {
  const state = lower(await rpc("cukcuk_sync_state", {}));
  try {
    const headers = await login(cfg);
    const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
    const start = str(state.start) || cfg.startDate || `${today.slice(0, 7)}-01`;
    const startMs = Date.parse(`${start}T00:00:00+07:00`);
    if (Number.isNaN(startMs)) throw new Error("CUKCUK_START_DATE phải có dạng YYYY-MM-DD.");
    const since =
      state.full === true
        ? new Date(Math.max(startMs, Date.now() - 3 * DAY_MS)).toISOString().slice(0, 19)
        : `${start}T00:00:00`;

    // Đọc riêng hóa đơn không gắn khách và có gắn khách. Mỗi nhóm luôn đọc trang 1, rồi tiếp từ chỗ lượt trước dừng.
    const heads = new Map<string, Row>();
    const patch: Record<string, unknown> = { start };
    let full = true;
    for (const HaveCustomer of [false, true]) {
      const cursor = HaveCustomer ? "cursor1" : "cursor0";
      let page = 1;
      let next = Math.max(2, num(state[cursor]));
      let end = false;
      for (let i = 0; i < MAX_PAGES && !end; i++) {
        const rows = list(
          await call(`${API}/api/v1/sainvoices/paging`, {
            method: "POST",
            headers,
            body: JSON.stringify({ Page: page, Limit: 100, BranchId: null, HaveCustomer, LastSyncDate: since }),
          })
        );
        for (const r of rows) if (str(r.refid) && str(r.refdate)) heads.set(str(r.refid), r);
        if (rows.length < 100) {
          end = true;
          next = page === 1 ? 2 : Math.max(2, page - 1);
        } else {
          page = page === 1 ? next : page + 1;
          next = page;
        }
      }
      patch[cursor] = next;
      if (!end) full = false;
    }

    const rows = [...heads.values()]
      .filter((r) => Date.parse(toVietnamInstant(r.refdate)) >= startMs)
      .sort((a, b) => str(b.refdate).localeCompare(str(a.refdate)));
    const signature = (r: Row) => [r.refdate, r.ordertype, r.paymentstatus, r.totalamount].map(str).join("|");
    // 0 chưa thanh toán: chờ; 1/2/3: đã bán; 4/5: đã hủy.
    const relevant = rows.filter((r) => num(r.paymentstatus) !== 0);
    const pending = relevant.length
      ? new Set(((await rpc("cukcuk_pending", { p_heads: relevant.map((r) => ({ ref_id: str(r.refid), signature: signature(r) })) })) as unknown[]).map(str))
      : new Set<string>();

    const batch: unknown[] = [];
    let fetched = 0;
    let stopped: Error | null = null;
    let more = !full;
    for (const id of pending) {
      const head = heads.get(id);
      if (!head) continue;
      if ([4, 5].includes(num(head.paymentstatus))) {
        batch.push({ ref_id: id, ref_no: str(head.refno), signature: signature(head), cancelled: true, total: num(head.totalamount) });
        continue;
      }
      if (fetched >= MAX_DETAIL) {
        more = true;
        break;
      }
      fetched++;
      try {
        const detail = lower(await call(`${API}/api/v1/sainvoices/detail/${encodeURIComponent(id)}`, { headers }));
        batch.push(toErpInvoice(head, detail, signature(head)));
      } catch (e) {
        stopped = e instanceof Error ? e : new Error(String(e));
        more = true;
        break;
      }
    }

    const saved = batch.length
      ? ((await rpc("sync_cukcuk_invoices", { p_invoices: batch })) as Omit<CukcukSyncResult, "more">)
      : { counts: {}, errors: [] };
    if (full) patch.full = true;
    await rpc("cukcuk_sync_state", { p_patch: { ...patch, last_ok: new Date().toISOString(), error: stopped?.message ?? "", more } });
    return { ...saved, more };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await rpc("cukcuk_sync_state", { p_patch: { error, last_error_at: new Date().toISOString() } }).catch(() => undefined);
    throw e;
  }
}
