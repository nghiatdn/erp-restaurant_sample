/**
 * Cloudflare Worker: mỗi 30 phút lấy hóa đơn CukCuk và ghi vào Supabase của ERP.
 * Không mở đường dẫn nào ra ngoài; chỉ chạy theo lịch trong wrangler.toml.
 */
import { syncCukcuk } from "../src/lib/cukcuk/sync";

interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  CUKCUK_APPID: string;
  CUKCUK_DOMAIN: string;
  CUKCUK_SECRET: string;
  CUKCUK_START_DATE?: string;
}

const REQUIRED = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "CUKCUK_APPID", "CUKCUK_DOMAIN", "CUKCUK_SECRET"] as const;

const worker = {
  async scheduled(_event: unknown, env: Env): Promise<void> {
    const missing = REQUIRED.filter((k) => !env[k]);
    if (missing.length) throw new Error(`Chưa đặt: ${missing.join(", ")}`);
    const base = env.SUPABASE_URL.trim().replace(/\/+$/, "");
    const key = env.SUPABASE_SERVICE_ROLE_KEY.trim();
    const result = await syncCukcuk(
      { appId: env.CUKCUK_APPID, domain: env.CUKCUK_DOMAIN, secret: env.CUKCUK_SECRET, startDate: env.CUKCUK_START_DATE },
      async (fn, args) => {
        const res = await fetch(`${base}/rest/v1/rpc/${fn}`, {
          method: "POST",
          headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify(args),
        });
        const text = await res.text();
        if (!res.ok) throw new Error(`Supabase ${fn}: HTTP ${res.status} ${text.slice(0, 200)}`);
        return text ? JSON.parse(text) : null;
      }
    );
    console.log(JSON.stringify(result));
  },
  fetch(): Response {
    return new Response("Not found", { status: 404 });
  },
};

export default worker;
