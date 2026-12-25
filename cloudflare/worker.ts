/**
 * Cloudflare Worker của ERP:
 *  - fetch: trang ERP (Next.js, đóng gói bằng OpenNext)
 *  - scheduled: mỗi 30 phút lấy hóa đơn CukCuk và ghi vào Supabase (lịch đặt trong wrangler.jsonc)
 */
import nextApp from "../.open-next/worker.js";
import { syncCukcuk } from "../src/lib/cukcuk/sync";

interface Env {
  NEXT_PUBLIC_SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  CUKCUK_APPID: string;
  CUKCUK_DOMAIN: string;
  CUKCUK_SECRET: string;
  CUKCUK_START_DATE?: string;
}

const REQUIRED = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "CUKCUK_APPID", "CUKCUK_DOMAIN", "CUKCUK_SECRET"] as const;

const worker = {
  async scheduled(_event: unknown, env: Env): Promise<void> {
    const missing = REQUIRED.filter((k) => !env[k]);
    if (missing.length) throw new Error(`Chưa đặt: ${missing.join(", ")}`);
    const base = env.NEXT_PUBLIC_SUPABASE_URL.trim().replace(/\/+$/, "");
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
  fetch(request: Request, env: Env, ctx: unknown): Promise<Response> {
    return nextApp.fetch(request, env, ctx);
  },
};

export default worker;
