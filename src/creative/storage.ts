/* Kho byte ảnh cho Creative Studio — một giao diện, nhiều nơi lưu (tái dùng hạ tầng có sẵn, không thêm dịch vụ):
   - supabase: Supabase Storage riêng tư (kho 'kmc-creative'; đọc thêm kho 'kavix-tai-lieu' của brand_assets) — cần SUPABASE_SERVICE_ROLE_KEY phía máy chủ.
   - db: kmc.creative_blobs (dự phòng khi chưa có khóa Storage), có trần dung lượng (creative_studio.db_storage_cap_mb).
   - vps: tư liệu Video Studio trên Video Worker (đọc qua URL ký, VIDEO_WORKER_TOKEN).
   - repo: tệp tĩnh trong repo (public/ads-media, public/img, assets/creative) — chỉ đọc.
   Byte không bao giờ bị ghi đè: khóa theo sha256. */
import type { PoolClient } from "pg";
import fs from "node:fs";
import path from "node:path";
import { AppError } from "@/lib/util";
import { sha256Hex } from "./imaging";
import { signGet } from "@/video/sign";

export type Mime = "image/png" | "image/jpeg" | "image/webp";
export interface StoredRef { storage: "db" | "supabase" | "repo" | "vps"; storage_path: string; sha256: string; size_bytes: number; mime_type: string }

const SUPA_URL = () => (process.env.SUPABASE_URL ?? "").replace(/\/+$/, "");
const SUPA_KEY = () => process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
export const supabaseStorageReady = () => /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(SUPA_URL()) && SUPA_KEY().length > 40;
const CREATIVE_BUCKET = "kmc-creative";
const REPO_ROOTS = ["public/ads-media", "public/img", "public/brand", "assets/creative"];

export async function dbStorageUsedMb(c: PoolClient): Promise<number> {
  return Number((await c.query("select coalesce(sum(size_bytes),0)::bigint b from kmc.creative_blobs")).rows[0].b) / 1e6;
}

/** Lưu byte (không ghi đè). Chọn nơi lưu theo cài đặt: auto = Supabase Storage nếu có khóa, không thì DB có trần. */
export async function putBytes(c: PoolClient, orgId: string, bytes: Buffer, mime: Mime, pref: "auto" | "db" | "supabase" = "auto", capMb = 150, f: typeof fetch = fetch): Promise<StoredRef> {
  const sha = sha256Hex(bytes);
  const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
  const useSupa = pref === "supabase" || (pref === "auto" && supabaseStorageReady());
  if (useSupa) {
    if (!supabaseStorageReady()) throw new AppError("STORAGE_NOT_CONFIGURED", "Chưa cấu hình SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY trên máy chủ");
    const key = `${orgId}/${sha.slice(0, 2)}/${sha}.${ext}`;
    const r = await f(`${SUPA_URL()}/storage/v1/object/${CREATIVE_BUCKET}/${key}`, {
      method: "POST", headers: { authorization: `Bearer ${SUPA_KEY()}`, "content-type": mime, "x-upsert": "false" }, body: new Uint8Array(bytes), signal: AbortSignal.timeout(30_000),
    });
    // 409 = tệp cùng sha256 đã có (nội dung giống hệt) → dùng lại.
    if (!r.ok) {
      const body = await r.text().catch(() => "");
      if (!(r.status === 409 || /duplicate|already exists/i.test(body))) throw new AppError("STORAGE_PUT", `Supabase Storage lỗi ${r.status}`);
    }
    return { storage: "supabase", storage_path: `${CREATIVE_BUCKET}/${key}`, sha256: sha, size_bytes: bytes.length, mime_type: mime };
  }
  const exists = (await c.query("select 1 from kmc.creative_blobs where sha256 = $1", [sha])).rowCount;
  if (!exists) {
    if ((await dbStorageUsedMb(c)) + bytes.length / 1e6 > capMb) throw new AppError("STORAGE_DB_FULL", `Kho ảnh trong DB đã chạm trần ${capMb} MB — cấu hình Supabase Storage (SUPABASE_SERVICE_ROLE_KEY) hoặc nâng trần`);
    await c.query("insert into kmc.creative_blobs (org_id, sha256, mime_type, size_bytes, bytes) values ($1,$2,$3,$4,$5) on conflict do nothing", [orgId, sha, mime, bytes.length, bytes]);
  }
  return { storage: "db", storage_path: `db/${sha}.${ext}`, sha256: sha, size_bytes: bytes.length, mime_type: mime };
}

export interface AssetLoc { id?: string; storage: string; storage_path: string; sha256: string; mime_type?: string }

/** Đọc byte của một tư liệu + kiểm sha256 (phát hiện tệp bị thay ngoài hệ thống). */
export async function getBytes(c: PoolClient, a: AssetLoc, f: typeof fetch = fetch): Promise<Buffer> {
  let b: Buffer;
  if (a.storage === "db") {
    const r = (await c.query("select bytes from kmc.creative_blobs where sha256 = $1", [a.sha256])).rows[0];
    if (!r) throw new AppError("BLOB_MISSING", "Không tìm thấy byte ảnh trong kho DB");
    b = r.bytes as Buffer;
  } else if (a.storage === "supabase") {
    if (!supabaseStorageReady()) throw new AppError("STORAGE_NOT_CONFIGURED", "Ảnh nằm trong Supabase Storage nhưng máy chủ chưa có SUPABASE_SERVICE_ROLE_KEY");
    const p = a.storage_path.replace(/^\/+/, "");
    if (!/^[a-z0-9-]+\/[\w./-]+$/.test(p) || p.includes("..")) throw new AppError("STORAGE_PATH", "Đường dẫn không hợp lệ");
    const r = await f(`${SUPA_URL()}/storage/v1/object/authenticated/${p}`, { headers: { authorization: `Bearer ${SUPA_KEY()}` }, signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new AppError("STORAGE_GET", `Supabase Storage lỗi ${r.status}`);
    b = Buffer.from(await r.arrayBuffer());
  } else if (a.storage === "repo") {
    const rel = path.normalize(a.storage_path).replace(/^(\.\.(\/|\\|$))+/, "");
    if (!REPO_ROOTS.some((r) => rel.startsWith(r + "/"))) throw new AppError("STORAGE_PATH", "Tệp repo ngoài thư mục cho phép");
    b = fs.readFileSync(path.join(process.cwd(), rel));
  } else if (a.storage === "vps") {
    const token = process.env.VIDEO_WORKER_TOKEN ?? "";
    const base = (await c.query("select value->>'worker_public_url' u from kmc.org_settings where key = 'video_studio'")).rows[0]?.u as string | undefined;
    if (!base || token.length < 32) throw new AppError("STORAGE_NOT_CONFIGURED", "Tư liệu nằm trên Video Worker nhưng chưa cấu hình worker_public_url/VIDEO_WORKER_TOKEN");
    const r = await f(base.replace(/\/$/, "") + signGet(token, a.storage_path, 600), { signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new AppError("STORAGE_GET", `Video Worker lỗi ${r.status}`);
    b = Buffer.from(await r.arrayBuffer());
  } else throw new AppError("STORAGE_KIND", `Nơi lưu ${a.storage} không hỗ trợ`);
  if (sha256Hex(b) !== a.sha256) throw new AppError("BLOB_HASH_MISMATCH", "Mã băm tệp không khớp — tệp đã bị thay đổi ngoài hệ thống");
  return b;
}

/** Tệp logo gốc (brand_assets 'logo/kavix-logo.png' — bản đã dùng cho Video Studio). Không vẽ lại logo. */
export const LOGO_FILE = () => path.join(process.cwd(), "assets", "creative", "brand", "kavix-logo.png");
export const FONT_DIR = () => path.join(process.cwd(), "public", "creative", "fonts");
export const fontFile = (w: "Regular" | "SemiBold" | "Bold" | "ExtraBold") => {
  const f = path.join(FONT_DIR(), `BeVietnamPro-${w}.ttf`);
  if (!fs.existsSync(f)) throw new AppError("FONT_MISSING", `Thiếu phông ${f}`);
  return f;
};
