import { defineCloudflareConfig } from "@opennextjs/cloudflare";

const config = {
  ...defineCloudflareConfig(),
  // Bản đóng gói cho Cloudflare dùng webpack, không dùng Turbopack.
  buildCommand: "npx next build",
};

export default config;
