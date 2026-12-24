import { startPlumeServer } from "./server.js";

const port = Number(process.env.PORT || process.argv[2] || 8787);
const host = process.env.HOST || "127.0.0.1";

async function main() {
  const handle = await startPlumeServer({ port, host });
  console.log(`[PlumeDrive] 后端核心已启动：${handle.url}`);
  console.log(`[PlumeDrive] MCP 服务与 Web 界面由该核心提供（静态托管 packages/web/dist 若已构建）。`);
  const shutdown = async () => {
    console.log("\n[PlumeDrive] 正在关闭服务…");
    try { await handle.close(); } finally { process.exit(0); }
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[PlumeDrive] 启动失败：", err?.message || err);
  process.exit(1);
});
