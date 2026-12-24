import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const children: ChildProcess[] = [];
const baseEnv = { ...process.env, NODE_USE_SYSTEM_CA: "1" };

function run(cmd: string, args: string[], label: string, extraEnv: Record<string, string> = {}) {
  const isWin = process.platform === "win32";
  const proc = spawn(isWin ? `${cmd}.cmd` : cmd, args, {
    cwd: root,
    env: { ...baseEnv, ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
  });
  proc.stdout?.on("data", (d) => process.stdout.write(`[${label}] ${d}`));
  proc.stderr?.on("data", (d) => process.stderr.write(`[${label}] ${d}`));
  children.push(proc);
  return proc;
}

const pnpmBin = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

run(pnpmBin, ["--filter", "@plumedrive/core", "dev"], "core", { PORT: "8787", HOST: "127.0.0.1" });
run(pnpmBin, ["--filter", "@plumedrive/web", "dev"], "web");

console.log("\n✨ PlumeDrive 云羽开发环境已启动：");
console.log("   界面预览：http://127.0.0.1:5173");
console.log("   后端 API：http://127.0.0.1:8787/health\n");

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const c of children) {
    try {
      if (process.platform === "win32" && c.pid) {
        spawn("taskkill", ["/pid", String(c.pid), "/T", "/F"], { stdio: "ignore" });
      } else c.kill("SIGTERM");
    } catch {}
  }
  setTimeout(() => process.exit(0), 500).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
