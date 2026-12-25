/** File do `opennextjs-cloudflare build` sinh ra; khai báo để typecheck chạy được khi chưa build. */
declare module "*.open-next/worker.js" {
  const handler: { fetch(request: Request, env: unknown, ctx: unknown): Promise<Response> };
  export default handler;
}
