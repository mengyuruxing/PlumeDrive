// 端到端冒烟测试：后端 REST、链接识别、MCP Streamable HTTP 协议握手
const base = process.env.PLUME_API_URL || "http://127.0.0.1:8787";

async function getJson(path) {
  const r = await fetch(base + path);
  if (!r.ok) throw new Error(`${path} -> HTTP ${r.status}: ${await r.text()}`);
  return r.json();
}

async function main() {
  const health = await getJson("/health");
  console.log("✓ /health:", health);

  const overview = await getJson("/api/overview");
  console.log("✓ /api/overview:", { providers: overview.providerCount, mcpUrl: overview.mcpUrl });

  const providers = await getJson("/api/providers");
  console.log(`✓ /api/providers (${providers.length}):`, providers.map((p) => p.id).join(", "));

  const rDetect = await fetch(base + "/api/links/detect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: "夸克：https://pan.quark.cn/s/abcdef1234 提取码：ab12\n百度 https://pan.baidu.com/s/1xyzXYZ?pwd=6666 磁力 magnet:?xt=urn:btih:0000000000000000000000000000000000000000",
    }),
  });
  const detected = await rDetect.json();
  console.log("✓ /api/links/detect:", detected.map((d) => `${d.provider}(${d.pwd || "-"})`).join(", "));

  const mcpStatus = await getJson("/api/mcp/status");
  console.log(`✓ MCP status: enabled=${mcpStatus.enabled}, url=${mcpStatus.url}, tools=${mcpStatus.toolCount}`);

  if (mcpStatus.enabled) {
    const mcpUrl = mcpStatus.url;
    const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    const initRes = await fetch(mcpUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "smoke-test", version: "1.0" } },
      }),
    });
    const initText = await initRes.text();
    if (!initRes.ok) throw new Error(`MCP initialize failed ${initRes.status}: ${initText}`);
    console.log("✓ MCP initialize OK (status", initRes.status + ")");

    const toolsRes = await fetch(mcpUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    const toolsText = await toolsRes.text();
    if (!toolsRes.ok) throw new Error(`MCP tools/list failed ${toolsRes.status}: ${toolsText}`);
    const parsed = toolsText.startsWith("event:") || toolsText.includes("data:")
      ? JSON.parse(toolsText.split("\n").find((l) => l.startsWith("data:")).slice(5).trim())
      : JSON.parse(toolsText);
    console.log("✓ MCP tools/list OK:", parsed.result.tools.map((t) => t.name).join(", "));
    if (parsed.result.tools.length !== 12) {
      throw new Error(`MCP tools/list 数量应为 12，实际 ${parsed.result.tools.length}`);
    }
    const toolNames = parsed.result.tools.map((t) => t.name);
    for (const removed of ["detect_links", "list_providers", "download_share", "save_share"]) {
      if (toolNames.includes(removed)) throw new Error(`MCP tools/list 仍暴露旧工具名 ${removed}`);
    }

    const callRes = await fetch(mcpUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "parse_share", arguments: { text: "https://www.123pan.com/s/abcdef 密码: 8888", mode: "detect" } },
      }),
    });
    const callText = await callRes.text();
    console.log("✓ MCP tools/call parse_share(mode=detect) status:", callRes.status, "preview:", callText.slice(0, 240).replace(/\n/g, " "));
  }
  console.log("\n全部冒烟测试通过 ✅");
}

main().catch((e) => {
  console.error("冒烟测试失败 ❌:", e?.message || e);
  process.exit(1);
});
