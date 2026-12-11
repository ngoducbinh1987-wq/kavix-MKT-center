/* KMC V3.2 — A01 chủ động điều hành, không chờ CEO giao (spec V3.2 mục 8).
   - Hằng ngày 07:40: code dò bất thường (quảng cáo, phễu, Sales, việc kẹt, chi phí AI) → A01 chẩn đoán, tự xử lý trong quyền, chỉ báo CEO khi có việc cần biết/quyết.
   - Thứ Hai 07:50: đánh giá kênh, ngân sách, hiệu quả đầu tư, chất lượng nhân sự AI, việc không tạo giá trị, kế hoạch tuần; đánh giá kết quả các quyết định đến hạn.
   - Ngày 1 08:00: đánh giá marketing theo doanh thu, lợi nhuận; đề xuất điều chỉnh chiến lược; đánh giá năng lực phòng.
   Số liệu và bất thường do code tính; AI chỉ chẩn đoán, chọn hành động, viết báo cáo. */
import type { PoolClient } from "pg";
import { out, saveArtifact, notifyRoles, type Handler } from "@/agents/ctx";
import { createWorkflowRun } from "@/core/workflows";
import { loadAdsReport } from "@/v31/ads/report";
import { brainSettings, checkPlan, executePlan, renderBrief, rememberDecisions, think } from "./brain";
import { dueForReview, recordOutcome, remember, memLine } from "./memory";
import { ictDate } from "@/lib/util";
import { CEO_DECISIONS, CEO_DECISIONS_VERSION } from "./knowledge";

export type ReviewKind = "daily" | "weekly" | "monthly";
export interface Signal { level: "cao" | "vua" | "thap"; area: string; text: string }

/** Bất thường tính bằng code (không gọi AI). */
export async function dailySignals(c: PoolClient, now = new Date()): Promise<Signal[]> {
  const S: Signal[] = [];
  const last3 = await loadAdsReport(c, { key: "3-ngay", label: "3 ngày", from: shift(ictDate(now), -3), to: shift(ictDate(now), -1), days: 3 }, now);
  for (const cp of last3.campaigns.filter((x) => ["ENABLED", "ACTIVE"].includes(x.status))) {
    const res = cp.conversions + cp.platformLeads;
    if (cp.spend >= 30_000 && res === 0 && cp.leads === 0) S.push({ level: "cao", area: "quảng cáo", text: `${cp.platform === "meta" ? "Facebook" : "Google"} "${cp.name}": chi ${fmt(cp.spend)} trong 3 ngày, 0 kết quả, 0 lead.` });
    if (cp.impressions === 0 && cp.spend === 0) S.push({ level: "vua", area: "quảng cáo", text: `${cp.platform === "meta" ? "Facebook" : "Google"} "${cp.name}" đang bật nhưng 3 ngày không có lượt hiển thị (kiểm tra duyệt quảng cáo, thanh toán, đối tượng).` });
    if (cp.impressions >= 2000 && cp.clicks / cp.impressions < 0.005) S.push({ level: "vua", area: "quảng cáo", text: `"${cp.name}": CTR ${(100 * cp.clicks / cp.impressions).toFixed(2)}% trên ${cp.impressions} lượt hiển thị — mẫu quảng cáo/đối tượng chưa hút.` });
  }
  for (const p of ["google", "meta"] as const) {
    const b = last3.platforms[p];
    if (b.caps.month && b.monthSpend >= 0.8 * b.caps.month) S.push({ level: "cao", area: "ngân sách", text: `${p === "meta" ? "Facebook" : "Google"} đã chi ${fmt(b.monthSpend)} / trần ${fmt(b.caps.month)} tháng.` });
  }
  if (last3.lastSync && Date.now() - new Date(last3.lastSync).getTime() > 3 * 3600_000) S.push({ level: "vua", area: "dữ liệu", text: `Số quảng cáo chưa đồng bộ từ ${last3.lastSync} (quá 3 giờ).` });
  const acc = (await c.query("select value from kmc.org_settings where key = 'meta_account'")).rows[0]?.value as { account_status?: number } | undefined;
  if (acc?.account_status && acc.account_status !== 1) S.push({ level: "cao", area: "quảng cáo", text: `Tài khoản quảng cáo Meta không ở trạng thái hoạt động (mã ${acc.account_status}).` });
  const leads = (await c.query(`select count(*) filter (where stage in ('new','qualifying','qualified','assigned') and sla_due_at < now())::int qh,
      count(*) filter (where stage = 'new' and created_at < now() - interval '24 hours')::int moi_24h, count(*) filter (where created_at > now() - interval '24 hours')::int hom_qua
    from kmc.leads where not is_test`)).rows[0];
  if (leads.qh) S.push({ level: "cao", area: "sales", text: `${leads.qh} lead quá hạn phản hồi theo SLA.` });
  if (leads.moi_24h) S.push({ level: "vua", area: "sales", text: `${leads.moi_24h} lead mới quá 24 giờ chưa được xử lý.` });
  const stuck = (await c.query(`select count(*)::int n from kmc.tasks where status in ('blocked','failed') and updated_at > now() - interval '3 days'`)).rows[0].n;
  if (stuck >= 3) S.push({ level: "vua", area: "vận hành", text: `${stuck} việc của đội AI bị chặn/lỗi trong 3 ngày.` });
  const ai = (await c.query(`select count(*)::int n, count(*) filter (where error_code is not null)::int e from kmc.llm_calls where created_at > now() - interval '24 hours' and mode = 'real'`)).rows[0];
  if (ai.n >= 10 && ai.e / ai.n > 0.05) S.push({ level: "vua", area: "AI", text: `Tỷ lệ lỗi gọi AI 24 giờ: ${Math.round(100 * ai.e / ai.n)}% (${ai.e}/${ai.n}), mục tiêu dưới 5%.` });
  return S;
}

const fmt = (n: number) => `${Math.round(n).toLocaleString("vi-VN")} đ`;
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

const REQUEST: Record<ReviewKind, string> = {
  daily: "Rà soát điều hành hằng ngày (A01 tự chủ động): kiểm tra hiệu quả Google Ads và Facebook Ads, phát hiện bất thường và nguyên nhân, cơ hội bán hàng mới, tiến độ Sales, điểm nghẽn phễu; tự điều chỉnh công việc trong phạm vi được phép. Không có gì bất thường thì không tạo việc.",
  weekly: "Đánh giá tuần (A01 tự chủ động): hiệu quả từng kênh, ngân sách và hiệu quả đầu tư, chất lượng nhân sự AI (lỗi, chi phí, kết quả), loại bỏ việc không tạo giá trị, kế hoạch tăng trưởng tuần tới; đánh giá kết quả thật các quyết định đến hạn (quyet_dinh_den_han) và rút bài học.",
  monthly: "Đánh giá tháng (A01 tự chủ động): hiệu quả marketing theo doanh thu và lợi nhuận, đề xuất điều chỉnh chiến lược, đánh giá lại năng lực toàn phòng marketing AI; đánh giá kết quả các quyết định đến hạn.",
};

/** W25:review — một lượt điều hành chủ động. */
export const a01Review: Handler = async (h) => {
  const kind = (String(h.task.input_json.kind ?? "daily") as ReviewKind);
  const signals = await h.db((c) => dailySignals(c));
  const due = kind === "daily" ? [] : await h.db((c) => dueForReview(c));
  if (kind === "daily" && !signals.length) return out({ status: "succeeded", summary: "Rà soát ngày: không có bất thường — không tạo việc, không gọi AI." });
  const t = await think(h, REQUEST[kind], {
    bat_thuong_code_phat_hien: signals,
    quyet_dinh_den_han: due.map((d, i) => ({ ma: `Q${i + 1}`, noi_dung: memLine(d) })),
  }, { forceComplexity: kind === "monthly" ? 3 : kind === "weekly" ? 2 : 1 });
  if (!t.plan) return out({ status: "blocked", summary: `Chưa chạy được rà soát (${t.reason})` });
  const plan = t.plan;
  const checked = await h.db((c) => checkPlan(c, plan, `${REQUEST[kind]} ${signals.map((s) => s.text).join(" ")}`, t.ctx._status));
  // Chủ động trong quyền: việc cần CEO duyệt chỉ tạo phiếu, không tự chạy.
  const ev = await h.db((c) => executePlan(c, h, checked.steps, { request: REQUEST[kind] }));
  await h.db(async (c) => {
    for (const r of plan.danh_gia_quyet_dinh) {
      const d = due[Number(r.ma.replace(/\D/g, "")) - 1];
      if (!d) continue;
      await recordOutcome(c, d.id, r.ket_qua, r.danh_gia);
      if (r.bai_hoc) await remember(c, h.orgId, { kind: r.danh_gia === "bad" ? "mistake" : "lesson", text: r.bai_hoc, source: "a01", by: "agent:A01", evidence: [`exec_memory:${d.id}`], taskId: h.task.id });
    }
    await rememberDecisions(c, h.orgId, h.task.id, REQUEST[kind], plan, ev);
  });
  const lines = renderBrief(plan, ev, checked.warnings);
  const title = kind === "daily" ? `A01 rà soát ngày ${ictDate().split("-").reverse().join("/")}` : kind === "weekly" ? "A01 đánh giá tuần" : "A01 đánh giá tháng";
  await h.db(async (c) => {
    await saveArtifact(c, h, "a01_review", title, { kind, signals, plan, evidence: ev, model: t.model });
    const important = kind !== "daily" || signals.some((s) => s.level === "cao") || ev.some((e) => e.status === "approval");
    if (important) await notifyRoles(c, h.orgId, ["ceo"], "a01_review", title, lines.slice(0, 3).join(" ").slice(0, 300), `/tasks/${h.task.root_id}`, `a01_review:${kind}:${ictDate()}`);
  });
  return out({ status: "succeeded", summary: lines.join("\n").slice(0, 3800) });
};

/** Lịch chạy (gọi mỗi nhịp tick). Mỗi kỳ một lần nhờ runKey. Chỉ khi bộ não mới đã bật. */
export async function scheduleOps(c: PoolClient, orgId: string, now = new Date()): Promise<number> {
  const bs = await brainSettings(c);
  if (!bs.enabled) return 0;
  // Nạp chỉ đạo CEO đã nêu vào bộ nhớ điều hành (một lần cho mỗi phiên bản danh sách).
  if ((bs as { seeded?: string }).seeded !== CEO_DECISIONS_VERSION) {
    for (const d of CEO_DECISIONS) await remember(c, orgId, { kind: d.kind, text: d.text, source: "ceo", sourceRef: `CEO ${d.ref}`, by: "system:a01-seed" });
    await c.query(`update kmc.org_settings set value = value || jsonb_build_object('seeded', $1::text), updated_at = now() where key = 'a01_brain'`, [CEO_DECISIONS_VERSION]);
  }
  const vn = new Date(now.getTime() + 7 * 3600_000);
  const hm = vn.getUTCHours() * 60 + vn.getUTCMinutes(), day = ictDate(now), dow = vn.getUTCDay();
  const due: ReviewKind[] = [];
  if (hm >= 7 * 60 + 40) due.push("daily");
  if (dow === 1 && hm >= 7 * 60 + 50) due.push("weekly");
  if (vn.getUTCDate() === 1 && hm >= 8 * 60) due.push("monthly");
  let n = 0;
  for (const kind of due) {
    const r = await createWorkflowRun(c, { orgId, workflowId: "W25", params: { kind }, createdBy: "system:a01-ops", runKey: `a01ops:${kind}:${day}`, title: `A01 ${kind === "daily" ? "rà soát ngày" : kind === "weekly" ? "đánh giá tuần" : "đánh giá tháng"}` });
    if (!r.duplicate) n++;
  }
  return n;
}
