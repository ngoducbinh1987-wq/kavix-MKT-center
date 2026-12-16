#!/usr/bin/env node
/* KMC Resource Manager — bộ thu TÙY CHỌN số đo Claude Max từ statusLine của Claude Code (không phụ thuộc gói ngoài).
   - Giữ nguyên statusLine đang dùng: chạy lệnh cũ (KMC_STATUSLINE_INNER) với cùng stdin và in đúng đầu ra của nó.
   - Chỉ lấy rate_limits.five_hour / seven_day (used_percentage, resets_at = Unix epoch GIÂY). Không đọc/gửi prompt, đường dẫn,
     session_id, transcript, khóa. Không gọi model. Không chặn terminal: gửi ở tiến trình tách rời, tối đa 1 lần/60 s.
   - Không tự sửa cấu hình cá nhân: người dùng tự thêm vào ~/.claude/settings.json (xem docs/rm/README.md).
   Cấu hình: file ~/.kmc-rm.env (quyền 600) chứa
     KMC_URL=https://kavix-mkt-center.vercel.app
     RM_QUOTA_INGEST_SECRET=<≥32 ký tự, trùng biến trên Vercel>
     KMC_RM_ACCOUNT_LABEL=<nhãn tài khoản Max, chỉ dùng để băm>
     KMC_STATUSLINE_INNER=<lệnh statusLine cũ, có thể bỏ trống>
   Tự kiểm: echo '{"rate_limits":{"five_hour":{"used_percentage":12,"resets_at":1999999999}}}' | node kmc-statusline.mjs --dry */
import { readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";

const envFile = process.env.KMC_RM_ENV_FILE ?? join(homedir(), ".kmc-rm.env");
const cfg = {};
try { for (const l of readFileSync(envFile, "utf8").split("\n")) { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) cfg[m[1]] = m[2].trim(); } } catch { /* chưa cấu hình → chỉ chạy statusLine cũ */ }
const stateDir = join(homedir(), ".cache", "kmc-rm");

export function extract(json, nowSec = Math.floor(Date.now() / 1000)) {
  const rl = json?.rate_limits;
  const out = {};
  for (const w of ["five_hour", "seven_day"]) {
    const o = rl?.[w];
    const p = o?.used_percentage, r = o?.resets_at;
    if (typeof p !== "number" || p < 0 || p > 100 || typeof r !== "number" || r < 1e9 || r >= 1e12 || r <= nowSec) continue; // sai miền/đơn vị hoặc đã qua reset
    out[w] = { used_percentage: Math.round(p * 100) / 100, resets_at: Math.floor(r) };
  }
  return Object.keys(out).length ? out : null;
}

async function send(file) {
  const payload = readFileSync(file, "utf8");
  const ts = String(Math.floor(Date.now() / 1000)), nonce = randomBytes(16).toString("hex");
  const sig = createHmac("sha256", cfg.RM_QUOTA_INGEST_SECRET).update(`${ts}.${nonce}.${payload}`).digest("hex");
  await fetch(`${cfg.KMC_URL.replace(/\/+$/, "")}/api/rm/quota`, { method: "POST", signal: AbortSignal.timeout(10_000),
    headers: { "content-type": "application/json", "x-kmc-ts": ts, "x-kmc-nonce": nonce, "x-kmc-sig": sig }, body: payload }).catch(() => undefined);
}

async function main() {
  if (process.argv[2] === "--send") return send(process.argv[3]);
  const chunks = [];
  for await (const ch of process.stdin) chunks.push(ch);
  const raw = Buffer.concat(chunks).toString("utf8");
  // 1) statusLine cũ: in nguyên đầu ra (không đổi giao diện người dùng)
  if (cfg.KMC_STATUSLINE_INNER) {
    const r = spawnSync(cfg.KMC_STATUSLINE_INNER, { input: raw, shell: true, encoding: "utf8", timeout: 2000 });
    process.stdout.write(r.stdout ?? "");
  }
  // 2) số đo hạn mức (im lặng nếu không có)
  let json = null;
  try { json = JSON.parse(raw); } catch { return; }
  const rl = extract(json);
  if (!rl) return;
  const label = cfg.KMC_RM_ACCOUNT_LABEL;
  if (!label) return;
  const body = JSON.stringify({ account_ref: createHash("sha256").update(`kmc-rm:${label}`).digest("hex").slice(0, 16), measured_at: Math.floor(Date.now() / 1000), rate_limits: rl });
  if (process.argv.includes("--dry")) { process.stderr.write(body + "\n"); return; }
  if (!cfg.KMC_URL || !cfg.RM_QUOTA_INGEST_SECRET || cfg.RM_QUOTA_INGEST_SECRET.length < 32) return;
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const last = join(stateDir, "last.json");
  try { if (Date.now() - statSync(last).mtimeMs < 60_000) return; } catch { /* lần đầu */ }
  writeFileSync(last, body, { mode: 0o600 });
  spawn(process.execPath, [fileURLToPath(import.meta.url), "--send", last], { detached: true, stdio: "ignore" }).unref();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
