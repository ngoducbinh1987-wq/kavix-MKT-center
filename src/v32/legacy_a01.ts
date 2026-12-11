/* KMC V3.2 — BẢN ĐÔNG CỨNG cách A01 lập kế hoạch TRƯỚC nâng cấp (git e86302c…b2a0ad2, src/agents/research_director.ts dòng 150–373),
   chỉ dùng để thi đối chứng (điểm gốc). Giữ nguyên văn cả lỗi cũ (chữ "google" bị coi là SEO). Không dùng cho vận hành. */
/* eslint-disable */
import { z } from "zod";
import type { PoolClient } from "pg";
import { cleanParams } from "@/core/workflows";
import { similarTopic } from "@/core/ai/context";
import { normalizeProvince, PROVINCES } from "@/core/dealer/provinces";
import { stripAccents } from "@/lib/util";
import type { SeoSignals } from "@/agents/research_director";
import { loadClaims } from "@/core/content";
import { isClaimUsable } from "@/core/qa/rules";
export const LegacyPlan = z.object({
  workflows: z.array(z.object({ workflow_id: z.enum(["W01", "W02", "W03", "W09"]), params: z.record(z.string(), z.unknown()), rationale: z.string() })).max(4),
  clarifications: z.array(z.string()).max(5),
});

const SEO_INTENT = /(seo|bai viet|viet bai|noi dung|landing|tu khoa|content|luu luong|truy cap|traffic|website|\bweb\b|google|tim kiem)/;
const DEALER_INTENT = /(dai ly|nha phan phoi|\bnpp\b|dealer|phan phoi)/;
const HOMEOWNER = /(xay nha|nha o|chu nha|biet thu|gia dinh|ho gia dinh|can ho)/;
const NEED_KEYWORD = "Cần từ khóa mục tiêu cho bài viết (đặt trong ngoặc kép)";

/** Who the article is for. "chu_nha" = people building their own house (CTA: báo giá, same as contractors). */
function inferAudience(text: string): "dai_ly" | "nha_thau" | "chu_nha" {
  const s = stripAccents(text);
  if (DEALER_INTENT.test(s) && !/nha thau/.test(s)) return "dai_ly";
  if (HOMEOWNER.test(s) && !/nha thau/.test(s)) return "chu_nha";
  return "nha_thau";
}

const AUDIENCE_LABEL: Record<string, string> = { dai_ly: "đại lý", nha_thau: "nhà thầu", chu_nha: "chủ nhà" };

interface _SeoSignalsUnused {
  queries: { query: string; clicks: number; impressions: number; position: number }[];
  gscAsOf: string | null;
  existingKeywords: string[];
  approvedLines: string[];   // product lines (e.g. "KAVIX F120") that have at least one approved, valid claim
  anyApprovedClaim: boolean;
  pendingClaims: { code: string; approvalId: string | null }[];
}
export interface SeoProposal { keyword: string; audience: string; source: string; technical: boolean; line?: string | null }

const BRAND_QUERY = /(kavix|heizka|\bbmt\b|cap chuyen dung|cong ty co phan|ihn)/;
const TECH = /(chong chay|iec|tieu chuan|chung nhan|lszh|chong nhieu|silicone|ph\s?\d{2,3}|f\s?120)/;

/** Keyword templates per audience × product line. Used only when Search Console has no usable query yet. */
const TEMPLATES: { keyword: string; audience: string[]; line: string | null }[] = [
  { keyword: "cáp tín hiệu chống cháy cho hệ thống báo cháy", audience: ["nha_thau"], line: "KAVIX F120" },
  { keyword: "cáp chống cháy cho hệ thống loa thông báo khẩn PA/VA", audience: ["nha_thau"], line: "KAVIX F120" },
  { keyword: "cách chọn cáp tín hiệu chống cháy cho công trình", audience: ["nha_thau"], line: "KAVIX F120" },
  { keyword: "dây điện chống cháy cho nhà ở", audience: ["chu_nha", "nha_thau"], line: "KAVIX HOMESAFE" },
  { keyword: "chọn dây điện an toàn khi xây nhà", audience: ["chu_nha"], line: null },
  { keyword: "cáp điều khiển chống nhiễu cho hệ thống BMS", audience: ["nha_thau"], line: "KAVIX CTRL" },
  { keyword: "làm đại lý dây cáp điện chống cháy", audience: ["dai_ly"], line: null },
  { keyword: "nhà phân phối cáp chống cháy tại miền Bắc", audience: ["dai_ly"], line: null },
];

/** Pick SEO keywords from REAL data first (Search Console queries), then from templates. Never invents an SKU.
 *  Returns at most one keyword to run now (budget) and the rest as proposals for the CEO. */
export function proposeSeoKeywords(text: string, sig: SeoSignals): { run: SeoProposal | null; alternatives: SeoProposal[]; notes: string[] } {
  const audience = inferAudience(text);
  const taken = new Set(sig.existingKeywords.map((k) => stripAccents(k)));
  const notes: string[] = [];
  const fromGsc: SeoProposal[] = sig.queries
    // real demand only: not brand/company-name searches, not ID-like strings; few impressions are fine if already near page 1–3
    .filter((q) => (q.impressions >= 2 || q.position <= 30) && q.query.trim().split(/\s+/).length >= 2 && !BRAND_QUERY.test(stripAccents(q.query))
      && !/\d{6,}/.test(q.query) && !taken.has(stripAccents(q.query)))
    .map((q) => ({ q, score: q.impressions * (q.position > 3 ? 1.5 : 1) + q.clicks * 5 }))
    .sort((a, b) => b.score - a.score)
    .map(({ q }) => ({ keyword: q.query.trim(), audience, technical: TECH.test(stripAccents(q.query)),
      source: `Search Console${sig.gscAsOf ? ` (đến ${sig.gscAsOf})` : ""}: ${q.impressions} lượt hiển thị, ${q.clicks} click, vị trí TB ${q.position}` }));
  const fromTpl: SeoProposal[] = TEMPLATES
    .filter((t) => t.audience.includes(audience) && !taken.has(stripAccents(t.keyword)))
    .map((t) => ({ keyword: t.keyword, audience, technical: TECH.test(stripAccents(t.keyword)),
      source: t.line ? `Mẫu từ khóa cho dòng ${t.line}${sig.approvedLines.includes(t.line) ? " (đã có claim duyệt)" : " (chưa có claim duyệt)"}` : "Mẫu từ khóa theo đối tượng",
      line: t.line }))
    // lines with an approved claim first: their articles can actually be written
    .sort((a, b) => Number(!!b.line && sig.approvedLines.includes(b.line)) - Number(!!a.line && sig.approvedLines.includes(a.line)))
    .map(({ keyword, audience: au, technical, source, line }) => ({ keyword, audience: au, technical, source, line }));
  if (!sig.queries.length) notes.push("Chưa có dữ liệu từ khóa Search Console (đồng bộ lần tới sẽ có) — đề xuất theo mẫu từ khóa của dòng sản phẩm.");
  const all = [...fromGsc, ...fromTpl];
  // A technical article without any approved claim would be blocked at the draft step — do not spend budget on it.
  // Template for a product line: the claim must belong to THAT line (an F120 test report says nothing about HOMESAFE).
  const runnable = (p: SeoProposal) => !p.technical || (p.line ? sig.approvedLines.includes(p.line) : sig.anyApprovedClaim);
  const run = all.find((p) => runnable(p) && !sig.existingKeywords.some((k) => similarTopic(k, p.keyword))) ?? null;
  if (!run && all.length) {
    notes.push(sig.pendingClaims.length
      ? `Các từ khóa phù hợp đều là chủ đề kỹ thuật, cần claim đã duyệt. Đang chờ duyệt: ${sig.pendingClaims.map((c) => c.code).join(", ")}.`
      : "Các từ khóa phù hợp đều là chủ đề kỹ thuật nhưng chưa có claim nào — Kỹ thuật cần nhập phiếu thử nghiệm/datasheet ở Kho kiến thức.");
  }
  // CEO 06/12/2026: "4 bài na ná chủ đề" — never propose near-copies of an existing article or of each other.
  const seen = [...sig.existingKeywords, ...(run ? [run.keyword] : [])];
  const alternatives: SeoProposal[] = [];
  for (const p of all) {
    if (p === run || alternatives.length >= 3 || seen.some((k) => similarTopic(k, p.keyword))) continue;
    alternatives.push(p);
    seen.push(p.keyword);
  }
  return { run, alternatives, notes };
}

/** Rule-based planner: deterministic routing of a CEO request to workflow templates. */
export function rulePlan(text: string): z.infer<typeof LegacyPlan> {
  const s = stripAccents(text);
  const provinces = [...new Set((PROVINCES.filter((p) => s.includes(stripAccents(p))) as string[]).concat(
    (text.match(/(?:tỉnh|thành phố|tp\.?)\s+([A-ZĐ][\p{L}]+(?:\s[A-ZĐ][\p{L}]+){0,3})/gu) ?? []).map((m) => normalizeProvince(m) ?? "").filter(Boolean),
  ))];
  const urls = text.match(/https?:\/\/[^\s,;]+/g) ?? [];
  const quoted = text.match(/[“"]([^”"]{3,80})[”"]/)?.[1];
  const wf: z.infer<typeof LegacyPlan>["workflows"] = [];
  const clar: string[] = [];
  // "nhà thầu" alone is an AUDIENCE (e.g. "thu hút nhà thầu PCCC vào website"), not a request to build a dealer list.
  if (DEALER_INTENT.test(s) || (/nha thau/.test(s) && !SEO_INTENT.test(s))) wf.push({ workflow_id: "W02", params: urls.length ? { provinces, company_urls: urls } : { provinces }, rationale: "Yêu cầu phát triển đại lý/nhà phân phối" });
  // Tin nội bộ KAVIX (menu Tin tức → Tin nội bộ Kavix): only facts the CEO gives in the request are written.
  const internalNews = /tin noi bo/.test(s);
  if (internalNews) {
    if (quoted) wf.push({ workflow_id: "W03", params: { keyword: quoted, audience: inferAudience(text), news_type: "noi_bo", ceo_note: text.slice(0, 1500) }, rationale: "Tin nội bộ KAVIX" });
    else clar.push("Cần tiêu đề tin nội bộ (đặt trong ngoặc kép) và sự kiện, thời gian, con số cụ thể — hệ thống chỉ viết đúng thông tin được cung cấp");
  }
  if (SEO_INTENT.test(s) && !internalNews) {
    if (quoted) wf.push({ workflow_id: "W03", params: { keyword: quoted, audience: inferAudience(text) }, rationale: "Yêu cầu nội dung/SEO" });
    else clar.push(NEED_KEYWORD);
  }
  if (/(thi truong|doi thu|nghien cuu)/.test(s)) {
    if (urls.length) wf.push({ workflow_id: "W01", params: { urls, provinces, question: text.slice(0, 300) }, rationale: "Yêu cầu nghiên cứu thị trường" });
    else clar.push("Cần danh sách URL nguồn công khai để nghiên cứu");
  }
  // "báo cáo" alone often means "report back to me" (e.g. "báo cáo phương án"), so W09 needs a KPI/data cue
  if (/(kpi|so lieu|tong hop|bao cao (ngay|tuan|thang|hang ngay|hang tuan|ket qua))/.test(s)) wf.push({ workflow_id: "W09", params: {}, rationale: "Yêu cầu báo cáo số liệu" });
  const wantsPlan = /(ke hoach|phuong an|chien luoc|lo trinh)/.test(s) && /(marketing|tiep thi|quang ba|truyen thong|ban hang|online)/.test(s);
  if (wantsPlan) clar.push("Lập phương án marketing tổng thể chưa có quy trình tự động — cần Claude/CEO soạn phương án để duyệt; sau khi duyệt, hệ thống chạy từng phần: đại lý (W02), bài viết theo từ khóa (W03), nghiên cứu theo URL (W01)");
  if (!wf.length && !clar.length) clar.push("Chưa xác định được loại việc — hãy nêu rõ: đại lý / bài viết (từ khóa) / nghiên cứu (URL) / báo cáo số liệu");
  return { workflows: wf, clarifications: clar };
}

export async function loadSeoSignals(c: PoolClient): Promise<SeoSignals & { targetProvinces: string[] }> {
  const set = async (key: string) => (await c.query("select value from kmc.org_settings where key = $1", [key])).rows[0]?.value ?? null;
  const gsc = await set("gsc_top_queries");
  const targets = await set("dealer_targets");
  const claims = await loadClaims(c);
  const lines = new Map((await c.query("select sku, product_line from kmc.products")).rows.map((r) => [r.sku as string, r.product_line as string]));
  const usable = claims.filter((cl) => isClaimUsable(cl, null));
  const pending = (await c.query(
    `select cl.code, (select a.id from kmc.approvals a where a.target_id = cl.id and a.status = 'pending' order by a.created_at desc limit 1) as approval_id
       from kmc.claims cl where cl.status = 'pending' order by cl.created_at`)).rows;
  return {
    queries: Array.isArray(gsc?.rows) ? gsc.rows : [],
    gscAsOf: gsc?.to ?? null,
    existingKeywords: (await c.query(`select keyword from kmc.content_items where keyword is not null and status <> 'cancelled'
      union select input_json->>'keyword' from kmc.tasks where workflow_id = 'W03' and step_key = 'brief' and status <> 'cancelled' and coalesce(input_json->>'keyword','') not in ('','<UNKNOWN>') and created_at > now() - interval '60 days'`)).rows.map((r) => r.keyword as string),
    approvedLines: [...new Set(usable.map((cl) => (cl.product_sku ? lines.get(cl.product_sku) : null)).filter((x): x is string => !!x))],
    anyApprovedClaim: usable.length > 0,
    pendingClaims: pending.map((r) => ({ code: r.code as string, approvalId: (r.approval_id as string | null) ?? null })),
    targetProvinces: Array.isArray(targets?.primary) ? targets.primary : [],
  };
}

type PlannedRun = { workflow_id: "W01" | "W02" | "W03" | "W09" | "W15" | "W19"; params: Record<string, unknown>; rationale: string };
type Proposal = { type: string; description: string; owner_role?: string; due_in_hours?: number; payload?: { workflow_id: PlannedRun["workflow_id"]; params: Record<string, unknown> } };

/** Fill what the CEO did not say from real data (GSC queries, approved claims, target provinces) instead of
 *  running a workflow with placeholders or stopping with a question. Anything not run is returned as a proposal. */
export function completePlan(text: string, workflows: PlannedRun[], clarifications: string[], sig: SeoSignals & { targetProvinces: string[] }, base: string) {
  const s = stripAccents(text);
  const runs: PlannedRun[] = workflows.map((w) => ({ ...w, params: cleanParams(w.params) }));
  const proposals: Proposal[] = [];
  const notes: string[] = [];
  let clar = [...clarifications];
  const wantsSeo = SEO_INTENT.test(s) || runs.some((w) => w.workflow_id === "W03");
  const hasKeywordRun = runs.some((w) => w.workflow_id === "W03" && w.params.keyword);
  if (wantsSeo && !hasKeywordRun) {
    const p = proposeSeoKeywords(text, sig);
    for (let i = runs.length - 1; i >= 0; i--) if (runs[i].workflow_id === "W03") runs.splice(i, 1);
    if (p.run) {
      runs.push({ workflow_id: "W03", params: { keyword: p.run.keyword, audience: p.run.audience }, rationale: `A01 tự chọn từ khóa "${p.run.keyword}" — ${p.run.source}` });
      notes.push(`Anh chưa nêu từ khóa nên A01 tự chọn "${p.run.keyword}" (${p.run.source}). Chạy 1 bài trước để giữ ngân sách AI ngày.`);
    }
    for (const a of p.alternatives) {
      proposals.push({ type: "create_task", owner_role: "ceo", due_in_hours: 72,
        description: `Viết bài SEO "${a.keyword}" cho ${AUDIENCE_LABEL[a.audience] ?? a.audience} — ${a.source}.`,
        payload: { workflow_id: "W03", params: { keyword: a.keyword, audience: a.audience } } });
    }
    notes.push(...p.notes);
    clar = clar.filter((c) => c !== NEED_KEYWORD && !/(từ khóa|keyword|đối tượng|audience|sku|sản phẩm)/i.test(c));
  }
  for (const w of runs) {
    if (w.workflow_id === "W03" && !w.params.audience) w.params.audience = inferAudience(text);
    if (w.workflow_id === "W02" && !(Array.isArray(w.params.provinces) && w.params.provinces.length) && sig.targetProvinces.length) {
      w.params.provinces = sig.targetProvinces;
      notes.push(`Chưa nêu tỉnh — dùng tỉnh mục tiêu đã chốt: ${sig.targetProvinces.join(", ")}.`);
    }
  }
  if (!runs.length && !wantsSeo) {
    // Nothing routable (e.g. "lập phương án marketing", "hướng đi tháng tới"): A01 drafts the options itself from data.
    const seo = proposeSeoKeywords(text, sig);
    const kws = [seo.run, ...seo.alternatives].filter((x): x is SeoProposal => !!x).slice(0, 3);
    for (const k of kws) proposals.push({ type: "create_task", owner_role: "ceo", due_in_hours: 72,
      description: `SEO: viết bài "${k.keyword}" cho ${AUDIENCE_LABEL[k.audience] ?? k.audience} — ${k.source}.`,
      payload: { workflow_id: "W03", params: { keyword: k.keyword, audience: k.audience } } });
    if (sig.targetProvinces.length) proposals.push({ type: "create_task", owner_role: "ceo", due_in_hours: 72,
      description: `Đại lý: A07 lọc và chấm điểm doanh nghiệp tại ${sig.targetProvinces.join(", ")}, giao Sales danh sách ưu tiên (cần thêm CSV/website doanh nghiệp tại ${base}/crm?tab=import nếu CRM còn trống).`,
      payload: { workflow_id: "W02", params: { provinces: sig.targetProvinces } } });
    proposals.push({ type: "create_task", owner_role: "ceo", due_in_hours: 24, description: "KPI: lập ngay báo cáo lead, yêu cầu báo giá, lượt truy cập, chi phí (ngoài báo cáo tự động mỗi sáng).",
      payload: { workflow_id: "W09", params: {} } });
    notes.push("Yêu cầu chưa khớp quy trình tự động nào — A01 lập sẵn các phương án dưới đây từ dữ liệu hiện có và gửi vào Phê duyệt; anh duyệt phương án nào thì phương án đó chạy ngay.");
    clar = clar.filter((c) => !/chưa có quy trình tự động|Chưa xác định được loại việc/.test(c));
  }
  for (const pc of sig.pendingClaims.slice(0, 4)) {
    proposals.push({ type: "request_approval", owner_role: "ceo", due_in_hours: 24,
      description: `Duyệt claim ${pc.code} để Agent được viết nội dung kỹ thuật${pc.approvalId ? `: ${base}/approvals/${pc.approvalId}` : " (Kho kiến thức)"}` });
  }
  return { runs, proposals, notes, clarifications: clar };
}

const CAT_HINT: [RegExp, string][] = [[/(dai ly|phan phoi) (thiet bi |vat tu )?(pccc|phong chay|bao chay)/, "dai_ly_pccc"], [/nha thau[^.,;]{0,20}(pccc|phong chay|bao chay)/, "nha_thau_pccc"], [/(m&e|co dien)/, "nha_thau_me"], [/(bms|elv|dien nhe)/, "nha_thau_bms"], [/(nha phan phoi|\bnpp\b)(?! (thiet bi |vat tu )?(pccc|phong chay))/, "npp_tinh"], [/dai ly(?! (thiet bi |vat tu )?(pccc|phong chay))/, "dai_ly_vat_tu_dien"]];
/** V3: CEO chỉ nêu mục tiêu. "Tìm đại lý/nhà thầu" → đi tìm thật trên web (W15) thay vì W02 chỉ lọc CRM đang có (thử 07/12: CRM trống tỉnh đó là kẹt);
 *  "nghiên cứu thị trường/đối thủ" → W19 tự tìm nguồn thay vì hỏi CEO xin URL. Tối đa 3 lượt tìm mỗi yêu cầu. */
export function v3Upgrade(text: string, runs: PlannedRun[], clarifications: string[], targetProvinces: string[]): { runs: PlannedRun[]; clarifications: string[] } {
  const s = stripAccents(text);
  const out: PlannedRun[] = [];
  for (const r of runs) {
    if (r.workflow_id !== "W02" || (r.params.company_urls as string[] | undefined)?.length || r.params.csv_text) { out.push(r); continue; }
    const named = (r.params.provinces as string[] | undefined)?.length ? (r.params.provinces as string[]) : targetProvinces;
    const cats = CAT_HINT.filter(([re]) => re.test(s)).map(([, k]) => k);
    if (!cats.length) cats.push(/nha thau/.test(s) ? "nha_thau_pccc" : "dai_ly_vat_tu_dien");
    const pairs = named.flatMap((province) => cats.map((category) => ({ province, category }))).slice(0, 3);
    for (const x of pairs) out.push({ workflow_id: "W15", params: x, rationale: `Tìm ${x.category} tại ${x.province} trên web, có nguồn kiểm chứng` });
  }
  let clar = clarifications;
  if (/(thi truong|doi thu|nghien cuu|goi thau|du an moi)/.test(s) && !out.some((r) => r.workflow_id === "W01")) {
    out.push({ workflow_id: "W19", params: { request: text.slice(0, 300) }, rationale: "Tự tìm thông tin thị trường có nguồn" });
    clar = clar.filter((x) => !/danh sách URL nguồn/.test(x));
  }
  return { runs: out, clarifications: clar };
}


/** Bản cũ chỉ hỏi AI khi luật không xếp được việc. */
export const legacyNeedsAi = (text: string) => !(rulePlan(text).workflows.length || SEO_INTENT.test(stripAccents(text)));

/** Cách cũ, chạy khô (không tạo việc): kế hoạch (luật hoặc AI) → bổ sung từ dữ liệu → nâng cấp V3. Trả danh sách việc sẽ giao. */
export async function legacyDecide(c: PoolClient, text: string, aiOut: z.infer<typeof LegacyPlan> | null, base: string, v3: boolean) {
  const plan = aiOut ?? rulePlan(text);
  const sig = await loadSeoSignals(c);
  const done = completePlan(text, plan.workflows as PlannedRun[], plan.clarifications, sig, base);
  if (v3) Object.assign(done, v3Upgrade(text, done.runs, done.clarifications, sig.targetProvinces));
  return done;
}
