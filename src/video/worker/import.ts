/* Nhập tư liệu đã chép vào /data/inbox (scp/WinSCP/Drive tải về) — không cần mở cổng.
   npx tsx src/video/worker/import.ts --owned --tags nha-may,day-chuyen [--product F120-KV15S2LZ] [--subject factory]
   --owned: tư liệu của Kavix/BMT (CEO xác nhận 14/12 kho "KAVIX - Kho ảnh Marketing") → dùng được ngay; không có cờ → chờ xác nhận quyền trên KMC. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { api } from "./main";

const TYPES: Record<string, [string, "video" | "image" | "audio"]> = { ".mp4": ["video/mp4", "video"], ".mov": ["video/quicktime", "video"], ".jpg": ["image/jpeg", "image"], ".jpeg": ["image/jpeg", "image"], ".png": ["image/png", "image"], ".webp": ["image/webp", "image"], ".mp3": ["audio/mpeg", "audio"] };
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };

async function run() {
  const data = process.env.VIDEO_DATA_DIR ?? "/data";
  const inbox = path.join(data, "inbox");
  const owned = process.argv.includes("--owned");
  const tags = (arg("--tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  fs.mkdirSync(path.join(data, "media"), { recursive: true });
  const files = fs.readdirSync(inbox).filter((f) => !f.startsWith("."));
  if (!files.length) { console.log(`inbox trống: chép tệp vào ${inbox} (trên VPS: /var/lib/kmc-video/inbox) rồi chạy lại`); return; }
  for (const f of files) {
    const ext = path.extname(f).toLowerCase();
    const t = TYPES[ext];
    if (!t) { console.log(`bỏ qua ${f} (định dạng chưa hỗ trợ; HEIC: đổi sang JPG trước)`); continue; }
    const src = path.join(inbox, f);
    const buf = fs.readFileSync(src);
    const sha = crypto.createHash("sha256").update(buf).digest("hex");
    const rel = `media/${sha}${ext === ".jpeg" ? ".jpg" : ext}`;
    if (!fs.existsSync(path.join(data, rel))) fs.copyFileSync(src, path.join(data, rel));
    const r = await api("asset", { kind: t[1], title: f, sha256: sha, mime_type: t[0], size_bytes: buf.length, storage_path: rel, source: "upload", source_ref: "inbox VPS",
      rights: owned ? "owned" : "needs_review", approved: owned, tags, product_codes: arg("--product") ? [arg("--product")] : [], subject: arg("--subject") ?? null });
    fs.renameSync(src, path.join(data, "inbox", `.done-${f}`));
    console.log(`${f}: ${JSON.stringify(r)}`);
  }
}
void run().catch((e) => { console.error(e); process.exit(1); });
