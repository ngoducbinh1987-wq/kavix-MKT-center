/* HTTP nhỏ của worker (sau Caddy/HTTPS): nhận tệp tải lên và trả tệp xem trước — chỉ với URL KMC đã ký, có hạn.
   Không liệt kê thư mục, không ghi ngoài DATA/media, giới hạn dung lượng. */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { verify, type UploadMeta } from "../sign";

const MAX_BYTES = 2 * 1024 ** 3;
const TYPES: Record<string, { ext: string; kind: "video" | "image" | "audio" }> = {
  "video/mp4": { ext: ".mp4", kind: "video" }, "video/quicktime": { ext: ".mov", kind: "video" }, "image/jpeg": { ext: ".jpg", kind: "image" },
  "image/png": { ext: ".png", kind: "image" }, "image/webp": { ext: ".webp", kind: "image" }, "audio/mpeg": { ext: ".mp3", kind: "audio" }, "audio/wav": { ext: ".wav", kind: "audio" },
};
const SERVE = /^(renders|thumbs|media)\/[\w.-]+\.(mp4|jpg|png|webp|mov)$/;

export function startFileServer(o: { dataDir: string; secret: string; port: number; allowOrigin?: string; onAsset: (a: Record<string, unknown>) => Promise<unknown> }) {
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    const q = (k: string) => u.searchParams.get(k) ?? "";
    res.setHeader("access-control-allow-origin", o.allowOrigin ?? process.env.KMC_URL ?? "");
    res.setHeader("access-control-allow-headers", "content-type, x-filename");
    if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
    try {
      if (req.method === "GET" && u.pathname.startsWith("/f/")) {
        const rel = decodeURIComponent(u.pathname.slice(3));
        if (!SERVE.test(rel) || !verify(o.secret, "get", rel, q("exp"), q("sig"))) { res.writeHead(403).end(); return; }
        const f = path.join(o.dataDir, rel);
        if (!fs.existsSync(f)) { res.writeHead(404).end(); return; }
        const size = fs.statSync(f).size;
        const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
        const type = rel.endsWith(".mp4") ? "video/mp4" : rel.endsWith(".mov") ? "video/quicktime" : rel.endsWith(".png") ? "image/png" : rel.endsWith(".webp") ? "image/webp" : "image/jpeg";
        if (range) {
          const start = Number(range[1] || 0), end = Math.min(size - 1, range[2] ? Number(range[2]) : size - 1);
          res.writeHead(206, { "content-type": type, "content-range": `bytes ${start}-${end}/${size}`, "accept-ranges": "bytes", "content-length": end - start + 1 });
          fs.createReadStream(f, { start, end }).pipe(res);
        } else { res.writeHead(200, { "content-type": type, "content-length": size, "accept-ranges": "bytes" }); fs.createReadStream(f).pipe(res); }
        return;
      }
      if (req.method === "POST" && u.pathname === "/upload") {
        if (!verify(o.secret, "put", q("meta"), q("exp"), q("sig"))) { res.writeHead(403).end(); return; }
        const meta = JSON.parse(Buffer.from(q("meta"), "base64url").toString()) as UploadMeta;
        const type = TYPES[String(req.headers["content-type"] ?? "").split(";")[0]];
        if (!type) { res.writeHead(415).end("Định dạng không hỗ trợ"); return; }
        const tmp = path.join(o.dataDir, "tmp", crypto.randomUUID());
        fs.mkdirSync(path.dirname(tmp), { recursive: true });
        const h = crypto.createHash("sha256");
        let n = 0;
        await new Promise<void>((resolve, reject) => {
          const w = fs.createWriteStream(tmp);
          req.on("data", (d: Buffer) => { n += d.length; if (n > MAX_BYTES) { req.destroy(); reject(new Error("Tệp quá lớn")); return; } h.update(d); w.write(d); });
          req.on("end", () => w.end(resolve));
          req.on("error", reject);
        });
        const sha = h.digest("hex");
        const rel = `media/${sha}${type.ext}`;
        fs.mkdirSync(path.join(o.dataDir, "media"), { recursive: true });
        if (fs.existsSync(path.join(o.dataDir, rel))) fs.rmSync(tmp); else fs.renameSync(tmp, path.join(o.dataDir, rel));
        const title = String(req.headers["x-filename"] ?? "tư liệu").slice(0, 200);
        const r = await o.onAsset({ kind: type.kind, title: decodeURIComponent(title), sha256: sha, mime_type: String(req.headers["content-type"]).split(";")[0], size_bytes: n, storage_path: rel, ...meta });
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(r));
        return;
      }
      if (u.pathname === "/health") { res.writeHead(200).end("ok"); return; }
      res.writeHead(404).end();
    } catch (e) {
      res.writeHead(400).end(String((e as Error).message ?? e).slice(0, 200));
    }
  });
  srv.requestTimeout = 30 * 60_000;
  srv.listen(o.port);
  return srv;
}
