// 读取本机登录分区 localStorage 中的真实 123 token（仅在内存使用，绝不输出明文），实测哪种鉴权组合返回 code:0
const fs = require("node:fs");
const path = require("node:path");

const lvl = path.join(process.env.APPDATA, "PlumeDrive 云羽", "Partitions", "plume-login-pan123-1798124101998", "Local Storage", "leveldb");
const txt = fs.readdirSync(lvl)
  .filter((f) => f.endsWith(".log") || f.endsWith(".ldb"))
  .map((f) => { try { return fs.readFileSync(path.join(lvl, f)).toString("utf8"); } catch { return ""; } })
  .join("\n");
const tokens = [...new Set(txt.match(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/g) || [])].filter((t) => t.length > 300);

console.log("Found candidate tokens in localStorage:", tokens.length, tokens.map((t) => "len=" + t.length));

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36";

async function tryOne(label, url, headers) {
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
    const text = await r.text();
    let j = null;
    try { j = JSON.parse(text); } catch {}
    const code = j?.code ?? `HTTP_${r.status}`;
    const msg = j?.message || (j ? "" : text.slice(0, 80));
    const nick = j?.data?.Nickname || j?.data?.nickname || j?.data?.Username || null;
    const maskedNick = nick ? String(nick).slice(0, 2) + "***" : null;
    console.log(`${code === 0 ? "✅" : "  "} ${label} | code=${code} msg=${String(msg).slice(0, 70)} ${maskedNick ? "nick=" + maskedNick : ""}`);
    return code === 0;
  } catch (e) {
    console.log(`  ${label} | ERR ${e.message}`);
    return false;
  }
}

(async () => {
  const token = tokens[0];
  if (!token) { console.log("No token found"); return; }
  const base = { "User-Agent": UA, platform: "web", "app-version": "3", loginuuid: "0123456789abcdef0123456789abcdef", Accept: "application/json, text/plain, */*" };
  const hosts = ["https://yun.123pan.cn", "https://yun.123pan.com", "https://www.123pan.com"];
  for (const h of hosts) {
    await tryOne(`Bearer only @ ${h}`, `${h}/b/api/user/info`, { ...base, authorization: `Bearer ${token}` });
  }
  const h = "https://yun.123pan.cn";
  await tryOne("Origin/Referer yun.123pan.cn + Bearer", `${h}/b/api/user/info`, { ...base, Origin: h, Referer: h + "/", authorization: `Bearer ${token}` });
  await tryOne("Origin/Referer www.123pan.com + Bearer", `${h}/b/api/user/info`, { ...base, Origin: "https://www.123pan.com", Referer: "https://www.123pan.com/", authorization: `Bearer ${token}` });
  for (const ck of ["token", "authorToken", "authorization", "access_token", "auth_token", "jwt_token", "tokenValue", "loginToken"]) {
    await tryOne(`Cookie ${ck}=<jwt> @ yun.123pan.cn`, `${h}/b/api/user/info`, { ...base, authorization: `Bearer ${token}`, Cookie: `${ck}=${token}` });
  }
  // 如果存在第二个 token（例如 user 对象里的另一个 JWT），也试一下
  if (tokens[1] && tokens[1] !== tokens[0]) {
    const t2 = tokens[1];
    await tryOne("2nd token Bearer @ yun.123pan.cn", `${h}/b/api/user/info`, { ...base, authorization: `Bearer ${t2}` });
    await tryOne("2nd token Cookie token= @ yun.123pan.cn", `${h}/b/api/user/info`, { ...base, authorization: `Bearer ${t2}`, Cookie: `token=${t2}` });
  }
})();
