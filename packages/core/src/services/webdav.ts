import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";

function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function safeJoin(root: string, urlPath: string): string {
  const base = path.resolve(root);
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const rel = decoded.replace(/^\/+/, "");
  const target = path.resolve(base, rel);
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error("Path outside WebDAV root");
  }
  return target;
}

export class WebDavServer {
  private server: http.Server | null = null;
  private currentUrl: string | undefined;
  private currentRoot = process.cwd();

  isRunning(): boolean {
    return Boolean(this.server?.listening);
  }

  url(): string | undefined {
    return this.currentUrl;
  }

  async start(opts: { host: string; port: number; rootDir: string; username: string; password: string }): Promise<string> {
    await this.stop();
    const rootDir = path.resolve(opts.rootDir);
    fs.mkdirSync(rootDir, { recursive: true });
    this.currentRoot = rootDir;

    const server = http.createServer(async (req, res) => {
      const sendXml = (status: number, body: string) => {
        res.writeHead(status, { "Content-Type": "application/xml; charset=utf-8", "Content-Length": Buffer.byteLength(body), "DAV": "1, 2", "MS-Author-Via": "DAV" });
        res.end(body);
      };
      try {
        // Basic auth
        if (opts.username) {
          const hdr = req.headers.authorization || "";
          const expected = "Basic " + Buffer.from(`${opts.username}:${opts.password || ""}`, "utf8").toString("base64");
          if (hdr !== expected) {
            res.writeHead(401, { "WWW-Authenticate": 'Basic realm="PlumeDrive"', "Content-Length": "0" });
            res.end();
            return;
          }
        }

        const method = (req.method || "GET").toUpperCase();
        res.setHeader("DAV", "1, 2");
        res.setHeader("MS-Author-Via", "DAV");
        res.setHeader("Allow", "OPTIONS, GET, HEAD, PROPFIND, PUT, MKCOL, MOVE, DELETE");

        if (method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }

        const target = safeJoin(rootDir, req.url || "/");
        const relHref = "/" + path.relative(rootDir, target).split(path.sep).filter(Boolean).map(encodeURIComponent).join("/");

        if (method === "PROPFIND") {
          const depth = req.headers.depth || "1";
          const stat = await fsp.stat(target).catch(() => null);
          if (!stat) { res.writeHead(404).end(); return; }

          const itemXml = (p: string, hrefBase: string, st: fs.Stats): string => {
            const isDir = st.isDirectory();
            const href = hrefBase.endsWith("/") || isDir ? (hrefBase.endsWith("/") ? hrefBase : hrefBase + "/") : hrefBase;
            return `<D:response><D:href>${xmlEscape(href)}</D:href><D:propstat><D:prop>` +
              `<D:displayname>${xmlEscape(path.basename(p) || "root")}</D:displayname>` +
              `<D:resourcetype>${isDir ? "<D:collection/>" : ""}</D:resourcetype>` +
              `<D:getcontentlength>${isDir ? 0 : st.size}</D:getcontentlength>` +
              `<D:getlastmodified>${st.mtime.toUTCString()}</D:getlastmodified>` +
              `<D:getcontenttype>${isDir ? "httpd/unix-directory" : "application/octet-stream"}</D:getcontenttype>` +
              `</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;
          };

          let responses = itemXml(target, relHref, stat);
          if (stat.isDirectory() && depth !== "0") {
            const entries = await fsp.readdir(target, { withFileTypes: true });
            for (const e of entries) {
              if (e.name.endsWith(".plume.json")) continue;
              const childStat = await fsp.stat(path.join(target, e.name)).catch(() => null);
              if (childStat) {
                const baseHref = relHref === "/" ? "/" : relHref + "/";
                responses += itemXml(path.join(target, e.name), baseHref + encodeURIComponent(e.name), childStat);
              }
            }
          }
          sendXml(207, `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${responses}</D:multistatus>`);
          return;
        }

        if (method === "GET" || method === "HEAD") {
          const stat = await fsp.stat(target).catch(() => null);
          if (!stat || stat.isDirectory()) { res.writeHead(404).end(); return; }
          const range = req.headers.range;
          res.setHeader("Accept-Ranges", "bytes");
          res.setHeader("Content-Type", "application/octet-stream");
          if (range) {
            const m = /bytes=(\d*)-(\d*)/.exec(range);
            const start = m && m[1] ? parseInt(m[1], 10) : 0;
            const end = m && m[2] ? parseInt(m[2], 10) : stat.size - 1;
            res.writeHead(206, { "Content-Range": `bytes ${start}-${end}/${stat.size}`, "Content-Length": end - start + 1 });
            if (method === "HEAD") { res.end(); return; }
            await pipeline(fs.createReadStream(target, { start, end }), res);
          } else {
            res.writeHead(200, { "Content-Length": stat.size });
            if (method === "HEAD") { res.end(); return; }
            await pipeline(fs.createReadStream(target), res);
          }
          return;
        }

        if (method === "PUT") {
          fs.mkdirSync(path.dirname(target), { recursive: true });
          await pipeline(req, fs.createWriteStream(target));
          res.writeHead(201);
          res.end();
          return;
        }

        if (method === "MKCOL") {
          fs.mkdirSync(target, { recursive: true });
          res.writeHead(201);
          res.end();
          return;
        }

        if (method === "DELETE") {
          await fsp.rm(target, { recursive: true, force: true });
          res.writeHead(204);
          res.end();
          return;
        }

        if (method === "MOVE") {
          const dest = req.headers.destination;
          if (!dest) { res.writeHead(400).end(); return; }
          const destPath = new URL(String(dest), `http://${req.headers.host || "localhost"}`).pathname;
          const destTarget = safeJoin(rootDir, destPath);
          fs.mkdirSync(path.dirname(destTarget), { recursive: true });
          await fsp.rename(target, destTarget);
          res.writeHead(201);
          res.end();
          return;
        }

        res.writeHead(405);
        res.end();
      } catch (e: any) {
        try { res.writeHead(500); res.end(String(e?.message || "error")); } catch {}
      }
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(opts.port, opts.host, () => resolve());
    });
    this.server = server;
    this.currentUrl = `http://${opts.host}:${opts.port}/`;
    return this.currentUrl;
  }

  async stop(): Promise<void> {
    const s = this.server;
    this.server = null;
    this.currentUrl = undefined;
    if (s) {
      (s as any).closeAllConnections?.();
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  }
}
