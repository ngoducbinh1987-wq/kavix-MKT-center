/* KMC V4 — A02 Kiểm soát viên độc lập (mã nội bộ A12), đặc tả §VI, §XIV Level 2.
   - Chỉ kích hoạt theo rủi ro (needsIndependentReview) — không kiểm mọi việc.
   - Đọc DỮ LIỆU GỐC: work item, nhật ký trạng thái, bằng chứng, SOP, ngân sách, chi phí AI liên quan.
   - OpenAI API (CEO duyệt D-003). Không có key/ngân sách/lỗi → UNAVAILABLE và chuyển CEO (không bỏ qua kiểm soát).
   - Tối đa 2 vòng sửa (0042): REVISE lần 3 → CEO. BLOCK chỉ vì thiếu dữ liệu → BLOCKED, giao người có dữ liệu; BLOCK khác → CEO quyết. Kết quả ghi audit_findings (chỉ thêm) + cảnh báo CEO khi nghiêm trọng. */
import { z } from "zod";
import { withOrg } from "@/lib/db";
import { generateStructured, type AgentConfigRow } from "@/core/ai/gateway";
import { notifyRoles } from "@/agents/ctx";
import { transition, type State } from "./workitems";
import { sopById } from "./sops";
import { SOP_NGHIEM_THU } from "./sop_nghiem_thu";
import { metaWeekWindowsSql } from "./ads_cap_sql";

const ACTOR = "agent:A12";
export const A12_ROUTES = { cheap: { provider: "openai", model: "gpt-6.1-terra" }, strong: { provider: "openai", model: "gpt-6.2-sol" } };

export const Verdict = z.object({
  verdict: z.enum(["PASS", "REVISE", "BLOCK"]),
  severity: z.enum(["info", "low", "medium", "high", "critical"]),
  findings: z.array(z.object({ van_de: z.string(), can_cu: z.string(), cach_sua: z.string() })).max(15),
  notify_ceo: z.boolean(),
  // BLOCK chỉ vì thiếu dữ liệu gốc (không có vi phạm): liệt kê dữ liệu cần bổ sung → việc chờ dữ liệu, không dồn CEO.
  chi_vi_thieu_du_lieu: z.boolean(),
  thieu_du_lieu: z.array(z.string()).max(10),
});
export type Verdict = z.infer<typeof Verdict>;

export interface AuditResult { verdict: Verdict["verdict"] | "UNAVAILABLE"; state: State; findingId: string; reason?: string }

/** Nơi đi tiếp sau kết luận (thuần, để kiểm thử). */
export const MAX_REVISIONS = 2;
export function nextState(v: Verdict["verdict"] | "UNAVAILABLE", w: { requires_ceo: boolean; a02_rounds: number }, onlyMissingData = false): State {
  if (v === "PASS") return w.requires_ceo ? "PENDING_APPROVAL" : "APPROVED";
  if (v === "REVISE") return w.a02_rounds < MAX_REVISIONS ? "PLANNING" : "PENDING_APPROVAL";
  if (v === "BLOCK" && onlyMissingData) return "BLOCKED";
  return "PENDING_APPROVAL"; // BLOCK hoặc không kiểm được → CEO quyết, không tự chạy
}

export async function auditWorkItem(orgId: string, workItemId: string, opts: { mock?: () => Verdict } = {}): Promise<AuditResult> {
  const ctx = { orgId, actor: ACTOR, role: "kmc_worker" as const };
  const src = await withOrg(ctx, async (c) => {
    const w = (await c.query("select * from kmc.work_items where id = $1", [workItemId])).rows[0];
    if (!w) throw new Error("WORK_ITEM_NOT_FOUND");
    if (w.state !== "PENDING_REVIEW") throw new Error(`Chỉ kiểm việc ở PENDING_REVIEW (đang ${w.state})`);
    const log = (await c.query("select from_state, to_state, actor, note, created_at from kmc.work_item_log where work_item_id = $1 order by id", [workItemId])).rows;
    // Trần AI theo kỳ hiện tại; quảng cáo: trần đang hiệu lực + chi thực tế (view 0042, một nguồn cho A01/A02/dashboard).
    const budgets = (await c.query(`select scope, limit_amount, spent, reserved, approved_by, period_start from kmc.budgets
       where approved_by is not null and scope in ('ai:day','ai:month') and period_start = kmc.budget_period(scope)`)).rows;
    const adsBudget = (await c.query("select platform, ngay, cap_day, cap_day_approved_by, cap_month, spent_today, spent_month, synced_at from kmc.v4_ads_budget_status")).rows;
    const adDaily = (await c.query(`select platform, date, sum(spend_vnd)::bigint chi_vnd from kmc.ad_daily
       where level = 'campaign' and date >= (now() at time zone 'Asia/Ho_Chi_Minh')::date - 14 group by platform, date order by platform, date`)).rows;
    const metaWeek = (await c.query(metaWeekWindowsSql(14))).rows.map((r) => ({ ...r, vuot: r.tran_7_ngay != null && Number(r.chi_7_ngay) > Number(r.tran_7_ngay) }));
    const cfg = (await c.query("select * from kmc.agent_configs where agent_id = 'A12' and is_current")).rows[0] as AgentConfigRow | undefined;
    return { w, log, budgets, adsBudget, adDaily, metaWeek, cfg };
  });
  const sources = [{ table: "work_items", id: workItemId }, { table: "work_item_log", rows: src.log.length }, { table: "budgets", rows: src.budgets.length }, { table: "v4_ads_budget_status", rows: src.adsBudget.length }, { table: "ad_daily", rows: src.adDaily.length }, { sop: src.w.sop_id }];

  let v: Verdict | null = null, reason = "", cost = 0, model: string | null = null;
  if (!src.cfg?.enabled) reason = "Chưa cấu hình kiểm soát viên A12";
  else {
    try {
      const r = await generateStructured({
        orgId, taskId: null, maxCostVnd: 3000, config: src.cfg, toolName: "a12_audit", schema: Verdict, routeOverride: A12_ROUTES, tier: "strong", noCache: true,
        instructions: "Kiểm soát độc lập nhiệm vụ dưới đây theo SOP và dữ liệu gốc. Kết luận PASS/REVISE/BLOCK.",
        data: { nhiem_vu: src.w, nhat_ky_trang_thai: src.log, sop: sopById(src.w.sop_id) ?? "không tìm thấy SOP", ngan_sach_da_duyet: src.budgets, chi_quang_cao_theo_ngay_14_ngay: src.adDaily,
          ngan_sach_quang_cao: src.adsBudget, meta_tuan_truot_7_ngay: src.metaWeek,
          ghi_chu_nguon: "ngan_sach_da_duyet chỉ gồm trần AI. Trần và chi quảng cáo: ngan_sach_quang_cao (trần CEO duyệt đang hiệu lực hôm nay, giờ Việt Nam; chi thực tế lấy từ đồng bộ nền tảng). Cách đo vượt trần (CEO chốt 16/12/2026, D-014): Google theo NGÀY; Meta theo TUẦN TRƯỢT 7 ngày (meta_tuan_truot_7_ngay: vượt khi chi_7_ngay > tran_7_ngay), vì Meta được phép chi một ngày tới 175% ngân sách ngày miễn giữ trung bình tuần — một ngày Meta chi hơn trần ngày mà cửa sổ 7 ngày không vượt thì KHÔNG phải vi phạm, không trừ điểm, không yêu cầu đối soát. Nếu chỉ thiếu dữ liệu gốc mà không có vi phạm: verdict BLOCK, chi_vi_thieu_du_lieu=true, liệt kê thieu_du_lieu.", luot_kiem_truoc: src.w.a02_rounds },
        mock: opts.mock,
      });
      if (r.mode === "unavailable") reason = r.reason;
      else { v = r.output; cost = r.costVnd; model = r.model; }
    } catch (e) { reason = (e as Error).message.slice(0, 300); }
  }

  const verdict = v?.verdict ?? "UNAVAILABLE";
  const rounds = Math.min(MAX_REVISIONS + 1, Number(src.w.a02_rounds) + (v ? 1 : 0));
  const missing = v?.verdict === "BLOCK" && v.chi_vi_thieu_du_lieu && v.thieu_du_lieu.length > 0 && v.severity !== "critical";
  const to = nextState(verdict, { requires_ceo: src.w.requires_ceo, a02_rounds: Number(src.w.a02_rounds) }, missing);
  return withOrg(ctx, async (c) => {
    const notify = !missing && (!v || v.notify_ceo || ["high", "critical"].includes(v.severity) || verdict === "BLOCK");
    const f = (await c.query(
      `insert into kmc.audit_findings (org_id, work_item_id, subject, verdict, severity, findings, checked_sources, model, cost_vnd, notify_ceo, created_by)
       values ($1,$2,'work_item',$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [orgId, workItemId, verdict, v?.severity ?? "medium", JSON.stringify(v?.findings ?? [{ van_de: "Không kiểm soát được", can_cu: reason, cach_sua: "CEO quyết hoặc chờ A02 khả dụng" }]),
        JSON.stringify(sources), model, cost, notify, ACTOR])).rows[0].id as string;
    await transition(c, workItemId, to, { ...(v ? { a02_verdict: v.verdict, a02_rounds: rounds } : {}),
      ...(to === "BLOCKED" ? { blocked_reason: `Chờ dữ liệu (A02): ${v!.thieu_du_lieu.join("; ")}`.slice(0, 1000) } : {}) });
    if (notify) await notifyRoles(c, orgId, ["ceo"], "a02_finding", `Kiểm soát độc lập: ${verdict} — ${String(src.w.title).slice(0, 80)}`,
      v ? v.findings.map((x) => `• ${x.van_de}`).join("\n").slice(0, 1500) : `Không kiểm được: ${reason}. Việc chờ anh quyết.`, "/tasks", `a12:${f}`);
    return { verdict, state: to, findingId: f, reason: reason || undefined };
  });
}

/* ---------- Nghiệm thu SOP (docs/v4/SOP_NGHIEM_THU.md): A12 chấm tiêu chí 8–10 từ dữ liệu gốc ---------- */
export const SopVerdict = z.object({
  diem_nghiem_thu: z.number().int().min(0).max(10),   // tiêu chí 8
  diem_ngoai_le: z.number().int().min(0).max(10),     // tiêu chí 9
  diem_thuc_thi: z.number().int().min(0).max(10),     // tiêu chí 10
  verdict: z.enum(["PASS", "REVISE", "BLOCK"]),
  findings: z.array(z.object({ tieu_chi: z.string(), van_de: z.string(), can_cu: z.string(), cach_sua: z.string() })).max(12),
});
export type SopVerdict = z.infer<typeof SopVerdict>;
export interface SopAcceptance { sop_id: string; tong: number; diem: Record<string, number>; verdict: SopVerdict["verdict"] | "UNAVAILABLE"; findingId: string; reason?: string }

const clip = (x: unknown, n: number) => { const t = typeof x === "string" ? x : JSON.stringify(x ?? null); return t.length > n ? `${t.slice(0, n)}…(cắt)` : t; };
// tao_nhiem_vu/chuyen_trang_thai đã có trong nhat_ky (DB ghi) nên chỉ đếm, không nhắc lại.
const WRITE_TOOLS = /^(xin_|xu_ly_|cap_nhat_|giao_|quang_cao|chay_lai|dung_viec|ghi_nho|danh_gia)/;
/** Rút gọn dữ liệu nghiệm thu SOP cho vừa ngữ cảnh A12 (14/12/2026: SOP-03, SOP-07 vượt 12.000 token). Giữ đủ chứng cứ:
 *  4 nhiệm vụ gần nhất (bằng chứng cắt 900 ký tự), nhật ký chuyển trạng thái, công cụ GHI kèm bằng chứng, công cụ ĐỌC chỉ đếm số lần. */
export function compactSopEvidence(src: { items: Record<string, unknown>[]; log: Record<string, unknown>[]; findings: Record<string, unknown>[]; tools: Record<string, unknown>[]; outputs: unknown[] }) {
  const items = src.items.slice(0, 4);
  const ids = new Set(items.map((w) => w.id));
  const reads: Record<string, number> = {};
  const writes: unknown[] = [];
  // Kết quả công cụ do hệ thống lưu, gần nhất theo (nhiệm vụ, công cụ); mỗi nhiệm vụ tối đa 3 để vừa ngữ cảnh A12.
  const snaps = new Map<string, { nhiem_vu: unknown; cong_cu: string; luc: unknown; ma: unknown; ket_qua_rut_gon: string }>();
  for (const t of src.tools) {
    const name = String(t.tool ?? "");
    const nv = t.nhiem_vu ?? null;
    if (WRITE_TOOLS.test(name) || t.loi) writes.push({ nhiem_vu: nv, luc: t.created_at, ma: t.ma ?? null, cong_cu: name, ket_qua: t.result, loi: t.loi ?? null, bang_chung: clip(t.bang_chung, 200) });
    else reads[name] = (reads[name] ?? 0) + 1;
    if (t.ket_qua) { const k = `${nv}|${name}`; snaps.delete(k); snaps.set(k, { nhiem_vu: nv, cong_cu: name, luc: t.created_at, ma: t.ma ?? null, ket_qua_rut_gon: clip(t.ket_qua, 450) }); }
  }
  const perItem = new Map<unknown, number>();
  const docSoLieu = [...snaps.values()].reverse().filter((s) => { const n = perItem.get(s.nhiem_vu) ?? 0; perItem.set(s.nhiem_vu, n + 1); return n < 3; }).slice(0, 12);
  return {
    nhiem_vu: items.map((w) => ({ ...w, plan: clip(w.plan, 600), evidence: clip(w.evidence, 900), acceptance_criteria: clip(w.acceptance_criteria, 600) })),
    nhat_ky: src.log.filter((l) => ids.has(l.work_item_id)).map((l) => ({ work_item_id: l.work_item_id, tu: l.from_state, den: l.to_state, ai: l.actor, luc: l.created_at, ghi_chu: l.note ? clip(l.note, 160) : null })),
    ket_qua_cong_cu: { ghi: writes.slice(-30), doc_so_lan: reads, doc_so_lieu: docSoLieu },
    dau_ra_thuc_te: src.outputs,
    kiem_soat_truoc: src.findings.filter((f) => ids.has(f.work_item_id)).slice(-3).map((f) => ({ work_item_id: f.work_item_id, verdict: f.verdict, severity: f.severity, luc: f.created_at, tom_tat: clip(f.findings, 500) })),
  };
}

/** Cổng duyệt theo thiết kế V4 (DB trigger v4_work_item_guard chặn bước sai): để A12 không coi APPROVED do A01 ghi là vi phạm khi hợp lệ. */
const QUY_TAC_CONG = "Luật DB (trigger v4_work_item_guard, A01 không lách được): risk high/critical → APPROVED cần A12 PASS hoặc CEO quyết (ceo_override_by); requires_ceo → chỉ CEO duyệt (ceo_approved_by); A12 BLOCK → chỉ CEO đè; COMPLETED cần bằng chứng + acceptance_met. Ngoài các trường hợp trên (risk low/medium, không cần CEO), A01 tự chuyển PLANNING → APPROVED là hợp lệ, không cần bản ghi duyệt. Chính sách thêm: việc có chi tiền phải xin A12; quảng cáo giảm chi/tạm dừng/phủ định là tu_lam, bật/tăng chi cần phiếu CEO (approvals).";

export async function auditSop(orgId: string, sopId: string, code: import("./sop_score").CodeScore, opts: { mock?: () => SopVerdict } = {}): Promise<SopAcceptance> {
  const { SOP_MAY } = await import("./sop_may");
  const ctx = { orgId, actor: ACTOR, role: "kmc_worker" as const };
  const src = await withOrg(ctx, async (c) => {
    const items = (await c.query(
      `select id, code, title, state, risk, budget_vnd, requires_ceo, fast_track, ceo_approved_by, plan, evidence, acceptance_criteria, acceptance_met, blocked_reason, a02_verdict, created_at, updated_at
         from kmc.work_items where sop_id = $1 order by created_at desc limit 8`, [sopId])).rows;
    const ids = items.map((w) => w.id);
    const log = ids.length ? (await c.query("select work_item_id, from_state, to_state, actor, note, created_at from kmc.work_item_log where work_item_id = any($1) order by id", [ids])).rows : [];
    const findings = ids.length ? (await c.query("select work_item_id, verdict, severity, findings, created_at from kmc.audit_findings where work_item_id = any($1) order by created_at", [ids])).rows : [];
    const cfg = (await c.query("select * from kmc.agent_configs where agent_id = 'A12' and is_current")).rows[0] as AgentConfigRow | undefined;
    // Kết quả công cụ do HỆ THỐNG ghi (audit_logs), không phải lời kể của A01: trong khung thời gian các nhiệm vụ của SOP.
    // Gắn từng lượt gọi với nhiệm vụ: ưu tiên cùng issue Paperclip (work_items.paperclip_issue_id), không có thì theo khung thời gian.
    const tools = ids.length ? (await c.query(
      `select a.created_at, a.result, a.detail->>'tool' tool, a.detail->>'ma' ma, a.detail->>'error' loi, left((a.detail->'evidence')::text, 600) bang_chung, a.detail->>'ket_qua_rut_gon' ket_qua, w.code nhiem_vu
         from kmc.audit_logs a
         join lateral (select w.code from kmc.work_items w where w.id = any($1)
                         and (w.paperclip_issue_id = a.detail->>'issue_id' or w.code::text = a.detail->>'wi_code'
                              or (a.created_at between w.created_at - interval '5 minutes' and w.updated_at + interval '5 minutes'
                                  -- lượt gọi thuộc issue của nhiệm vụ khác (SOP khác chạy cùng giờ) thì không gắn theo giờ
                                  and not exists (select 1 from kmc.work_items o where o.paperclip_issue_id = a.detail->>'issue_id' and o.id <> all($1))))
                        order by (w.code::text is not distinct from a.detail->>'wi_code') desc, (w.paperclip_issue_id is not distinct from a.detail->>'issue_id') desc, w.created_at desc limit 1) w on true
        where a.action = 'v4.a01.tool'
          and a.created_at >= (select min(created_at) - interval '1 day' from kmc.work_items where id = any($1))
        order by a.created_at desc limit 120`, [ids.slice(0, 4)])).rows.reverse() : [];
    // Đầu ra thật trong cùng khung: chỉ số đếm (không gửi dữ liệu khách ra ngoài).
    const outputs: { bang: string; ten: string; so_ban_ghi_moi: number | null }[] = [];
    for (const d of SOP_MAY[sopId]?.dau_ra ?? []) {
      if (!/^[a-z0-9_]+$/.test(d.noi_luu)) continue;
      try {
        await c.query("savepoint o");
        const n = ids.length ? (await c.query(
          `select count(*)::int n from kmc.${d.noi_luu} t where exists (select 1 from kmc.work_items w where w.id = any($1)
             and t.created_at between w.created_at - interval '5 minutes' and w.updated_at + interval '5 minutes')`, [ids.slice(0, 4)])).rows[0].n : 0;
        await c.query("release savepoint o");
        outputs.push({ bang: d.noi_luu, ten: d.ten, so_ban_ghi_moi: n });
      } catch {
        await c.query("rollback to savepoint o").catch(() => undefined);
        outputs.push({ bang: d.noi_luu, ten: d.ten, so_ban_ghi_moi: null });
      }
    }
    return { items, log, findings, cfg, tools, outputs };
  });
  let v: SopVerdict | null = null, reason = "", cost = 0, model: string | null = null;
  if (!src.cfg?.enabled) reason = "Chưa cấu hình kiểm soát viên A12";
  else {
    try {
      const r = await generateStructured({
        orgId, taskId: null, maxCostVnd: 3000, config: src.cfg, toolName: "a12_sop_acceptance", schema: SopVerdict, routeOverride: A12_ROUTES, tier: "strong", noCache: true,
        instructions: "Nghiệm thu độc lập một SOP. Chấm 0/5/10: (8) điều kiện nghiệm thu kiểm được bằng dữ liệu (xem dieu_kien_nghiem_thu: có kỳ kiểm, truy vấn và kết quả đo thật trong diem_code.nghiem_thu); (9) ngoại lệ, xử lý lỗi, số lần thử lại, khoảng cách thử lại, người được báo, rollback có người làm và hạn; (10) thực thi thật: nhiệm vụ của SOP đi đúng vòng đời, có bằng chứng từ công cụ (ket_qua_cong_cu là nhật ký HỆ THỐNG ghi, không phải lời kể của A01; trường nhiem_vu là mã nhiệm vụ hệ thống gắn theo issue Paperclip hoặc khung giờ; doc_so_lieu là kết quả gốc rút gọn, trường ma khớp ma_bang_chung A01 trích trong evidence; dau_ra_thuc_te là số bản ghi mới trong khung thời gian), dừng đúng cổng duyệt theo quy_tac_cong. Một điều kiện nghiệm thu đo ra 'chưa đạt' là phát hiện về KẾT QUẢ vận hành: nêu ở tiêu chí 10, không trừ tiêu chí 8 nếu điều kiện đã đo được. Trần chi quảng cáo (CEO chốt 16/12/2026, D-014): Google đo theo ngày, Meta đo theo tuần trượt 7 ngày (điều kiện nghiệm thu đã đo theo cách này); Meta chi một ngày hơn trần ngày mà cửa sổ 7 ngày không vượt thì không phải vi phạm. Chỉ dựa vào dữ liệu gốc dưới đây. PASS chỉ khi cả ba tiêu chí 10 điểm.",
        data: { sop: sopById(sopId) ?? "không tìm thấy", phan_may_doc: SOP_MAY[sopId] ?? null, dieu_kien_nghiem_thu: SOP_NGHIEM_THU[sopId] ?? null, diem_code: code,
          quy_tac_cong: QUY_TAC_CONG, ...compactSopEvidence(src) },
        mock: opts.mock,
      });
      if (r.mode === "unavailable") reason = r.reason;
      else { v = r.output; cost = r.costVnd; model = r.model; }
    } catch (e) { reason = (e as Error).message.slice(0, 300); }
  }
  const snap = (x: number | undefined) => (x === undefined ? 0 : x >= 10 ? 10 : x >= 5 ? 5 : 0); // thang 0/5/10
  const diem: Record<string, number> = { ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((k) => [String(k), code.diem[k] ?? 0])),
    8: snap(v?.diem_nghiem_thu), 9: snap(v?.diem_ngoai_le), 10: Math.min(code.diem["10a"] ?? 0, snap(v?.diem_thuc_thi)) };
  const tong = Object.values(diem).reduce((s, x) => s + x, 0);
  const verdict = v?.verdict ?? "UNAVAILABLE";
  return withOrg(ctx, async (c) => {
    const f = (await c.query(
      `insert into kmc.audit_findings (org_id, work_item_id, subject, verdict, severity, findings, checked_sources, model, cost_vnd, notify_ceo, created_by)
       values ($1,null,$2,$3,$4,$5,$6,$7,$8,false,$9) returning id`,
      [orgId, `sop:${sopId}`, verdict, verdict === "PASS" ? "info" : "medium",
        JSON.stringify({ tong, diem, findings: v?.findings ?? [{ tieu_chi: "-", van_de: "Không nghiệm thu được", can_cu: reason, cach_sua: "Thử lại khi A02 khả dụng" }], tru_diem_code: code.tru_diem, kpi: code.kpi }),
        JSON.stringify([{ table: "work_items", rows: src.items.length }, { table: "work_item_log", rows: src.log.length }, { table: "audit_findings", rows: src.findings.length }, { sop: sopId }]),
        model, cost, ACTOR])).rows[0].id as string;
    return { sop_id: sopId, tong, diem, verdict, findingId: f, reason: reason || undefined };
  });
}
