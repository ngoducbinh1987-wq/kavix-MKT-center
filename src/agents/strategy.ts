/* KMC V2.3 — W22:strategy (A01): văn bản chiến lược marketing 90 ngày.
   Khung (mục tiêu, việc, hạn, chức danh) đã do code lập trong kmc.plans (director.ts). Model mạnh chỉ viết phần cần tư duy:
   định vị theo nhóm khách, thông điệp, kênh, lộ trình tháng, rủi ro, quyết định cần CEO — 1 lần/kỳ 90 ngày.
   Kiểm bằng code: mọi con số trong văn bản phải có trong dữ liệu đầu vào; có số lạ → ghi lại để CEO thấy, không tự sửa số. */
import { z } from "zod";
import { out, saveArtifact, type Handler } from "./ctx";
import { marketMap } from "@/core/engine/director";
import { PLAYBOOKS } from "@/core/growth/segments";
import { numbersNotInFacts } from "./technical";
import { pilotStatus } from "@/core/engine/pilot";

export const STRATEGY_PROMPT_VERSION = "strategy-v1-2026-12-07";

/** Model mạnh đôi khi trả mảng lồng nhau dạng chuỗi JSON (lỗi thật 07/12 lần chạy đầu: "roadmap" là chuỗi) → tự giải mã trước khi kiểm schema. */
const arr = <T extends z.ZodTypeAny>(t: T) => z.preprocess((v) => { if (typeof v !== "string") return v; try { return JSON.parse(v); } catch { return v; } }, t);
const cut = (n: number) => z.string().transform((x) => (x.length > n ? x.slice(0, n - 1) + "…" : x));
const Strategy = z.object({
  positioning: cut(1500).describe("Định vị KAVIX 90 ngày: cho ai, khác biệt gì, dựa trên bằng chứng nào (≤ 900 ký tự)"),
  objectives: arr(z.array(z.object({ goal: cut(300), kpi: cut(200), owner: cut(40) })).min(3).max(6)),
  segments: arr(z.array(z.object({ segment: cut(80), why: cut(500), message: cut(400), channels: arr(z.array(cut(80)).max(5)), owner: cut(40) })).min(2).max(5)),
  roadmap: arr(z.array(z.object({ month: z.coerce.number().int().min(1).max(3), focus: cut(300), deliverables: arr(z.array(cut(200)).max(6)), owner: cut(40) })).length(3)),
  risks: arr(z.array(z.object({ risk: cut(300), mitigation: cut(300) })).max(5)),
  ceo_decisions: arr(z.array(cut(300)).max(5)).describe("Chỉ những việc vượt thẩm quyền A01: ngân sách, chính sách giá/đại lý, liên hệ khách, kênh cần CEO cấp quyền"),
});
type StrategyT = z.output<typeof Strategy>;

export function renderStrategy(s: StrategyT, start: string): string {
  const L: string[] = [`## Chiến lược marketing 90 ngày (từ ${start.slice(8, 10)}/${start.slice(5, 7)}/${start.slice(0, 4)})`, "", `**Định vị.** ${s.positioning}`, "", "**Mục tiêu**"];
  s.objectives.forEach((o) => L.push(`- ${o.goal} — đo: ${o.kpi} — phụ trách: ${o.owner}`));
  L.push("", "**Nhóm khách ưu tiên**");
  s.segments.forEach((x) => L.push(`- ${x.segment}: ${x.why} Thông điệp: ${x.message} Kênh: ${x.channels.join(", ")}. Phụ trách: ${x.owner}.`));
  L.push("", "**Lộ trình**");
  s.roadmap.forEach((r) => L.push(`- Tháng ${r.month} — ${r.focus} (${r.owner}): ${r.deliverables.join("; ")}`));
  if (s.risks.length) { L.push("", "**Rủi ro**"); s.risks.forEach((r) => L.push(`- ${r.risk} → ${r.mitigation}`)); }
  if (s.ceo_decisions.length) { L.push("", "**Cần CEO quyết**"); s.ceo_decisions.forEach((d) => L.push(`- ${d}`)); }
  return L.join("\n");
}

export const a01Strategy: Handler = async (h) => {
  const start = String((h.task.input_json as { quarter_start?: string }).quarter_start ?? "");
  const ctx = await h.db(async (c) => {
    const plan = (await c.query("select id, items, inputs, narrative from kmc.plans where period = 'quarter' and period_start = $1", [start])).rows[0];
    const map = await marketMap(c);
    const pilot = await pilotStatus(c);
    const guidance = ((await c.query("select value->'items' v from kmc.org_settings where key = 'ceo_guidance'")).rows[0]?.v ?? []) as { text: string }[];
    const claims = (await c.query("select statement from kmc.claims where status = 'approved' order by created_at limit 6")).rows.map((r) => r.statement as string);
    return { plan, map, pilot, guidance: guidance.slice(-10).map((g) => g.text), claims };
  });
  if (!ctx.plan) return out({ status: "failed", summary: `Chưa có khung kế hoạch quý từ ${start}` });
  if (ctx.plan.narrative) return out({ status: "succeeded", summary: "Chiến lược kỳ này đã có — không viết lại (0 lần gọi AI)." });
  const data = {
    ky_90_ngay_tu: start,
    viec_khung: ctx.plan.items,
    ban_do_thi_truong_top: ctx.map.cells.slice(0, 10).map((x) => ({ tinh: x.province, nhom: x.label, ho_so: x.profiles, da_xac_minh: x.verified, lead: x.leads, tin_hieu: x.signals_open, dong_sp: x.lines, khoang_trong: x.gap })),
    kpi_thi_diem: ctx.pilot.rows.map((r) => ({ chi_so: r.label, muc_tieu: r.target, thuc_te: r.actual })),
    nhom_khach: PLAYBOOKS.map((p) => ({ nhom: p.label, uu_tien: p.priority, dong_sp: p.lines, thong_diep: p.message })),
    claim_da_duyet: ctx.claims,
    chi_dao_ceo: ctx.guidance,
    gioi_han: ["Ngân sách AI tối đa 2.000.000 đ/tháng", "Chưa có ngân sách quảng cáo được duyệt", "Chưa kết nối Facebook/Zalo/TikTok/YouTube", "Liên hệ khách cần CEO duyệt", "Không hứa giá/chiết khấu"],
  };
  const gen = await h.llm<StrategyT>({
    tier: "strong", maxTokens: 7000, timeoutMs: 180_000, // đo thật 07–08/12: bản đầy đủ 4.792 token; trần 3.500 bị cắt cụt 4 lần (5.629 đ)
    instructions: `Bạn là Giám đốc Marketing B2B ngành dây cáp điện (cáp chống cháy, cáp điều khiển) của KAVIX. Viết chiến lược marketing 90 ngày cụ thể, làm được với nguồn lực trong dữ liệu.
Yêu cầu: bám khung việc và KPI đã có; chọn 2–5 nhóm khách ưu tiên và giải thích bằng số liệu bản đồ thị trường; thông điệp chỉ dùng claim đã duyệt; mỗi mục có chức danh phụ trách (A01–A11 hoặc Sales/CEO).
Chỉ dùng con số có trong dữ liệu; không tự đặt chỉ tiêu mới; không hứa giá, chiết khấu, thời gian giao hàng. Văn phong ngắn, rõ, tiếng Việt.`,
    data, schema: Strategy, toolName: "strategy_90d",
    mock: () => ({ positioning: "Mô phỏng", objectives: [{ goal: "x", kpi: "x", owner: "A01" }, { goal: "y", kpi: "y", owner: "A07" }, { goal: "z", kpi: "z", owner: "A03" }],
      segments: [{ segment: "a", why: "a", message: "a", channels: [], owner: "A07" }, { segment: "b", why: "b", message: "b", channels: [], owner: "A07" }],
      roadmap: [1, 2, 3].map((m) => ({ month: m, focus: "x", deliverables: [], owner: "A01" })), risks: [], ceo_decisions: [] }),
  });
  if (gen.mode === "unavailable") return out({ status: "blocked", summary: `Chưa viết được chiến lược (${gen.reason}); khung kế hoạch vẫn chạy.` });
  if (gen.mode === "mock") return out({ status: "blocked", summary: "Chế độ mô phỏng — không ghi chiến lược" });
  const text = renderStrategy(gen.output, start);
  const strange = numbersNotInFacts(text, JSON.stringify(data) + " 90 1 2 3 " + start);
  await h.db(async (c) => {
    await c.query("update kmc.plans set narrative = $2, inputs = inputs || $3 where id = $1 and narrative is null", [ctx.plan.id, text,
      JSON.stringify({ strategy_prompt: STRATEGY_PROMPT_VERSION, numbers_not_in_data: strange, written_at: new Date().toISOString() })]);
    await saveArtifact(c, h, "strategy_90d", `Chiến lược 90 ngày từ ${start}`, { ...gen.output, numbers_not_in_data: strange });
  });
  return out({ status: "succeeded", summary: `Đã viết chiến lược 90 ngày: ${gen.output.segments.length} nhóm khách ưu tiên, ${gen.output.ceo_decisions.length} việc cần CEO quyết.${strange.length ? ` Có ${strange.length} con số không có trong dữ liệu (${strange.slice(0, 5).join(", ")}) — đã ghi lại để rà.` : " Mọi con số có nguồn trong dữ liệu."}`,
    warnings: strange.length ? [`Số không có trong dữ liệu: ${strange.join(", ")}`] : [] });
};
