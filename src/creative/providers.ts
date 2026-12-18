/* Adapter tạo/sửa ảnh AI (skill creative-image-gen) — OpenAI Images + Google Gemini Image qua API chính thức.
   FAIL CLOSED: chỉ gọi khi (1) cờ ai_generation/ai_editing bật, (2) provider bật + có model trong cài đặt (không hardcode),
   (3) có giá/ảnh do NGƯỜI xác minh, (4) đặt chỗ ngân sách thành công (ai:day, ai:month, ai:agent:A13:day), (5) có khóa API phía máy chủ.
   Ảnh AI chỉ là NỀN/BỐI CẢNH: sản phẩm thật luôn được ghép lại bằng code sau đó (PRODUCT LOCK). */
import sharp from "sharp";
import { withOrg } from "@/lib/db";
import { AppError } from "@/lib/util";
import type { CreativeSettings, ImageProviderCfg } from "./settings";
import { usableImageProviders, providerDailyMax } from "./settings";
import { gate, idemKey, linkReservation } from "@/rm/gate";
import { extraMonthScopes } from "@/core/ai/budget";

export interface ImageRequest { prompt: string; width: number; height: number; image?: Buffer | null; mask?: Buffer | null }
export interface ImageResult { png: Buffer; provider: string; model: string; cost_vnd: number; request_id: string | null; latency_ms: number }
type Fetch = typeof fetch;

/** Kích thước gửi nhà cung cấp (theo baoyu-image-gen v2.2.0): bội 16, cạnh dài ≤ 3840, tỉ lệ ≤ 3:1, tối thiểu 655.360 điểm ảnh; giữ tỉ lệ khung đích. */
export function providerSize(w: number, h: number): { w: number; h: number } {
  const r = Math.min(3, Math.max(1 / 3, w / h));
  let H = Math.sqrt(Math.max(655_360, Math.min(w * h, 2_359_296)) / r), W = H * r;
  const s = Math.min(1, 3840 / Math.max(W, H)); W *= s; H *= s;
  const m16 = (x: number) => Math.max(16, Math.round(x / 16) * 16);
  return { w: m16(W), h: m16(H) };
}

/** Prompt nền an toàn: bỏ mọi ký tự điều khiển, cắt dài, luôn thêm ràng buộc không chữ/logo/sản phẩm. */
export function safeBackgroundPrompt(p: string): string {
  // eslint-disable-next-line no-control-regex -- loại ký tự điều khiển khỏi prompt (chống chèn lệnh)
  const clean = p.replace(/[\u0000-\u001f<>`]/g, " ").replace(/\s+/g, " ").trim().slice(0, 900);
  return `${clean}. Background plate only: empty space reserved for a product to be composited later. No text, no letters, no logo, no watermark, no cable, no product, no people's faces.`;
}

async function callOpenAI(cfg: ImageProviderCfg, req: ImageRequest, key: string, f: Fetch): Promise<{ png: Buffer; id: string | null }> {
  const size = providerSize(req.width, req.height);
  let res: Response;
  if (req.image) {
    const form = new FormData();
    form.append("model", cfg.model!); form.append("prompt", req.prompt); form.append("size", `${size.w}x${size.h}`); form.append("n", "1");
    form.append("image[]", new Blob([new Uint8Array(await sharp(req.image).png().toBuffer())], { type: "image/png" }), "image.png");
    if (req.mask) form.append("mask", new Blob([new Uint8Array(await sharp(req.mask).png().toBuffer())], { type: "image/png" }), "mask.png");
    res = await f("https://api.openai.com/v1/images/edits", { method: "POST", headers: { authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(180_000) });
  } else {
    res = await f("https://api.openai.com/v1/images/generations", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ model: cfg.model, prompt: req.prompt, size: `${size.w}x${size.h}`, n: 1 }), signal: AbortSignal.timeout(180_000) });
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new AppError("IMAGE_PROVIDER_ERROR", `OpenAI ${res.status}: ${String(j?.error?.message ?? "").slice(0, 200)}`);
  const b64 = j?.data?.[0]?.b64_json;
  if (!b64) throw new AppError("IMAGE_PROVIDER_ERROR", "OpenAI không trả ảnh (b64_json)");
  return { png: Buffer.from(b64, "base64"), id: res.headers.get("x-request-id") };
}

async function callGemini(cfg: ImageProviderCfg, req: ImageRequest, key: string, f: Fetch): Promise<{ png: Buffer; id: string | null }> {
  const parts: unknown[] = [{ text: req.prompt }];
  if (req.image) parts.push({ inline_data: { mime_type: "image/png", data: (await sharp(req.image).png().toBuffer()).toString("base64") } });
  const ar = (() => { const r = req.width / req.height; const opts: [string, number][] = [["1:1", 1], ["4:5", 0.8], ["9:16", 0.5625], ["16:9", 1.7778], ["4:3", 1.3333], ["3:4", 0.75]]; return opts.sort((a, b) => Math.abs(a[1] - r) - Math.abs(b[1] - r))[0][0]; })();
  const res = await f(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model!)}:generateContent`, {
    method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: ar } } }), signal: AbortSignal.timeout(180_000) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new AppError("IMAGE_PROVIDER_ERROR", `Gemini ${res.status}: ${String(j?.error?.message ?? "").slice(0, 200)}`);
  const p = (j?.candidates?.[0]?.content?.parts ?? []).find((x: { inlineData?: { data?: string }; inline_data?: { data?: string } }) => x.inlineData?.data || x.inline_data?.data);
  const data = p?.inlineData?.data ?? p?.inline_data?.data;
  if (!data) throw new AppError("IMAGE_PROVIDER_ERROR", "Gemini không trả ảnh");
  return { png: Buffer.from(data, "base64"), id: j?.responseId ?? null };
}

const KEY_ENV: Record<string, string> = { openai: "OPENAI_API_KEY", gemini: "GEMINI_API_KEY" };

/** Lượt đã dùng hôm nay (giờ VN) theo nhà cung cấp: mỗi lượt giữ chỗ ghi 1 audit 'creative.image_slot'; lỗi không tính phí ghi 'creative.image_slot_release'. */
export async function imageUsageToday(c: import("pg").PoolClient): Promise<Record<string, number>> {
  const rows = (await c.query(
    `select detail->>'provider' p, sum(case when action = 'creative.image_slot' then 1 else -1 end)::int n from kmc.audit_logs
      where action in ('creative.image_slot','creative.image_slot_release')
        and created_at >= (date_trunc('day', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh')
      group by 1`)).rows as { p: string; n: number }[];
  return Object.fromEntries(rows.map((r) => [r.p, Math.max(0, r.n)]));
}

/** Trạng thái sẵn sàng (cho giao diện + luồng): chọn nhà cung cấp theo thứ tự cài đặt (GPT trước, Gemini sau),
    chỉ lấy nhà cung cấp có khóa máy chủ và còn lượt trong ngày. Không lộ khóa. */
export function imageProviderStatus(s: CreativeSettings, purpose: "generate" | "edit", used: Record<string, number> = {}): { ready: boolean; provider: ImageProviderCfg | null; reasons: string[] } {
  const reasons: string[] = [];
  if (!s.enabled) reasons.push("Creative Studio đang tắt");
  if (purpose === "generate" && !s.ai_generation) reasons.push("Cờ 'Tạo ảnh AI' đang tắt");
  if (purpose === "edit" && !s.ai_generation) reasons.push("Cờ 'Tạo ảnh AI' đang tắt (sửa nền bằng AI dùng cùng ngân sách)");
  const usable = usableImageProviders(s);
  const withKey = usable.filter((p) => !!process.env[KEY_ENV[p.id]]);
  const free = withKey.filter((p) => { const m = providerDailyMax(p); return m === null || (used[p.id] ?? 0) < m; });
  if (!usable.length) reasons.push("Chưa có nhà cung cấp ảnh được bật với model + giá/ảnh đã xác minh (Cài đặt Creative Studio)");
  else if (!withKey.length) reasons.push(`Thiếu ${usable.map((p) => KEY_ENV[p.id]).join("/")} trên máy chủ`);
  else if (!free.length) reasons.push(`Hết lượt hôm nay (${withKey.map((p) => `${p.id} ${used[p.id] ?? 0}/${providerDailyMax(p)}`).join(", ")}) — dùng nền thật/nền phẳng`);
  return { ready: reasons.length === 0, provider: free[0] ?? withKey[0] ?? usable[0] ?? null, reasons };
}

/** Gọi tạo/sửa nền. Đặt chỗ ngân sách trước, đối soát sau; mọi lượt (kể cả lỗi) ghi vào kmc.llm_calls. */
export async function generateBackground(orgId: string, s: CreativeSettings, req: ImageRequest, o: { taskId?: string | null; purpose: string; f?: Fetch }): Promise<ImageResult> {
  const ctx = { orgId, actor: "agent:A13", role: "kmc_worker" as const };
  const st = imageProviderStatus(s, req.image ? "edit" : "generate", await withOrg(ctx, imageUsageToday));
  if (!st.ready || !st.provider) throw new AppError("IMAGE_PROVIDER_UNAVAILABLE", st.reasons.join("; "));
  const p = st.provider, key = process.env[KEY_ENV[p.id]]!, price = Number(p.price_vnd_per_image), cap = providerDailyMax(p);
  // AI Resource Manager: ảnh mới phải dự trù cả lượt GPT duyệt (A14). SHADOW chỉ ghi; ENFORCE hoãn/chặn trước khi giữ chỗ.
  const rm = await gate({ orgId, agentId: "A13", purpose: o.purpose, taskId: o.taskId ?? null, provider: p.id, model: p.model ?? null, kind: "image", estCostVnd: price,
    idempotencyKey: idemKey("img", o.taskId ?? null, o.purpose, req.prompt, String(req.width), String(req.height), req.image ? "edit" : "gen"), reviewEstVnd: s.gpt_review ? s.review_max_cost_vnd : 0 });
  // Trần lượt/ngày cưỡng chế ở máy chủ: khóa theo nhà cung cấp + đếm lại trong CÙNG giao dịch với giữ chỗ ngân sách (2 yêu cầu đồng thời không vượt trần).
  const rid: string = await withOrg(ctx, async (c) => {
    if (cap !== null) {
      await c.query("select pg_advisory_xact_lock(hashtext($1))", [`creative_image_slot:${orgId}:${p.id}`]);
      const n = (await imageUsageToday(c))[p.id] ?? 0;
      if (n >= cap) throw new AppError("IMAGE_DAILY_CAP", `${p.id} đã dùng ${n}/${cap} lượt hôm nay (trần CEO duyệt)`);
    }
    const id = (await c.query("select kmc.reserve_budget_v2($1, $2, $3, null) id", [["ai:day", "ai:month", "ai:agent:A13:day"], [...(rm?.extraScopes ?? []), ...extraMonthScopes(p.id)], Math.ceil(price)])).rows[0].id as string;
    await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'agent:A13','creative.image_slot','budget_reservation',$2,$3)",
      [orgId, id, JSON.stringify({ provider: p.id, model: p.model, purpose: o.purpose, cap })]);
    return id;
  });
  await linkReservation(orgId, rm?.id, rid);
  const t0 = Date.now();
  const log = (c: import("pg").PoolClient, mode: string, cost: number, err: string | null, id: string | null) => c.query(
    `insert into kmc.llm_calls (org_id, task_id, agent_id, purpose, provider, model, tier, mode, escalated, request_hash, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_vnd, saved_vnd, latency_ms, quality_ok, error_code, web_searches)
     values ($1,$2,'A13',$3,$4,$5,null,$6,false,$7,0,0,0,0,$8,0,$9,$10,$11,0)`,
    [orgId, o.taskId ?? null, o.purpose, p.id, p.model, mode, id ?? "-", cost, Date.now() - t0, err === null, err]);
  try {
    const prompt = safeBackgroundPrompt(req.prompt);
    const r = p.id === "openai" ? await callOpenAI(p, { ...req, prompt }, key, o.f ?? fetch) : await callGemini(p, { ...req, prompt }, key, o.f ?? fetch);
    // Ảnh trả về phải giải mã được; đưa về đúng khung đích (cover) — không kéo méo.
    const png = await sharp(r.png, { limitInputPixels: 40_000_000 }).resize(req.width, req.height, { fit: "cover" }).png().toBuffer();
    await withOrg(ctx, async (c) => { await c.query("select kmc.settle_budget($1, $2)", [rid, price]); await log(c, "real", price, null, r.id); });
    return { png, provider: p.id, model: p.model!, cost_vnd: price, request_id: r.id, latency_ms: Date.now() - t0 };
  } catch (e) {
    // Lỗi trước khi nhà cung cấp nhận lệnh/HTTP lỗi: không tính phí → hủy đặt chỗ. Không rõ (timeout) → ghi chi phí chưa xác định (chặn chi tiếp tới khi đối soát).
    const unknown = (e as Error).name === "TimeoutError" || /aborted|timeout/i.test((e as Error).message);
    await withOrg(ctx, async (c) => {
      await c.query(unknown ? "select kmc.settle_budget($1, null)" : "select kmc.release_budget($1)", [rid]);
      // Lỗi chắc chắn không tính phí → trả lại lượt; timeout (chưa rõ phí) vẫn tính lượt.
      if (!unknown) await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'agent:A13','creative.image_slot_release','budget_reservation',$2,$3)",
        [orgId, rid, JSON.stringify({ provider: p.id })]);
      await log(c, "real", 0, unknown ? "TIMEOUT_COST_UNKNOWN" : "PROVIDER_ERROR", null);
    });
    throw e;
  }
}
