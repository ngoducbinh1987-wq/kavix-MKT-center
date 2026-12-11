import { a01Economics } from "@/core/economics";
import { smtpConfigFromEnv } from "@/core/adapters/email";
import { z } from "zod";
import { v3Config } from "@/v3/config";
import { out, saveArtifact, runArtifact, notifyRoles, aiFeatures, nonUrgent, type Handler } from "./ctx";
import { relevantChunks, similarTopic } from "@/core/ai/context";
import { safeFetch, type FetchedPage } from "@/core/research/fetch";
import { buildKpiSnapshot, type KpiSnapshot } from "@/core/reports";
import { cleanParams, createWorkflowRun, WORKFLOWS } from "@/core/workflows";
import { loadClaims } from "@/core/content";
import { isClaimUsable } from "@/core/qa/rules";
import { appUrl } from "@/core/mailer";
import { requestApproval } from "@/core/approvals";
import { openAssignment, unsupportedDeliverable } from "@/core/ceo-assignments";
import { expertReceipt, renderReceipt } from "./ceo_answer";
import type { PoolClient } from "pg";
import { normalizeProvince, PROVINCES } from "@/core/dealer/provinces";
import { ictDate, sha256, stripAccents } from "@/lib/util";
import { a01BrainPlan } from "@/v32/handler";

const Extract = z.object({
  facts: z.array(z.object({ source_ref: z.string(), fact: z.string(), confidence: z.number().min(0).max(1), is_inference: z.boolean() })).max(40),
  opportunities: z.array(z.object({ province: z.string().nullable(), text: z.string(), source_refs: z.array(z.string()) })).max(10),
});

/** A02 — fetch permitted public pages, keep evidence, extract facts tied to real URLs. */
export const a02Research: Handler = async (h) => {
  const inp = h.task.input_json as { urls?: string[]; question?: string; provinces?: string[] };
  const urls: string[] = [...new Set((inp.urls ?? []).filter((u) => /^https?:\/\//.test(u)))].slice(0, 15);
  if (!urls.length) {
    // Proactive: use the org's saved public sources before asking anyone.
    const saved = await h.db(async (c) => (await c.query("select value from kmc.org_settings where key = 'research_sources'")).rows[0]?.value ?? null);
    for (const u of (Array.isArray(saved?.urls) ? saved.urls : []) as string[]) if (/^https?:\/\//.test(u) && urls.length < 15) urls.push(u);
  }
  if (!urls.length) {
    const where = (inp.provinces ?? []).join(", ") || "các tỉnh mục tiêu";
    return out({
      status: "blocked",
      summary: `Chưa có nguồn công khai nào để nghiên cứu (${where}). A02 chỉ trích dữ kiện từ trang có thật nên cần ít nhất 1 URL.`,
      missing_inputs: ["Danh sách URL nguồn công khai được phép thu thập"],
      proposed_actions: [
        { type: "create_task", owner_role: "ceo", due_in_hours: 48, description: `Giao lại kèm URL, ví dụ: «Nghiên cứu thị trường cáp chống cháy tại ${where}: https://… , https://…» (website đối thủ, trang tin ngành PCCC/xây dựng, danh bạ hiệp hội).` },
        { type: "update_brief", owner_role: "marketing", due_in_hours: 72, description: "Lưu danh sách nguồn công khai dùng chung (Cài đặt → research_sources) để lần sau A02 tự dùng, không phải hỏi lại." },
      ],
    });
  }
  const pages: FetchedPage[] = [];
  const warnings: string[] = [];
  for (const u of urls) {
    await h.checkpoint();
    try { pages.push(await safeFetch(u)); } catch (e) { warnings.push(`Không thu thập được ${u}: ${(e as Error).message}`); }
  }
  if (!pages.length) return out({ status: "needs_review", summary: `Không đọc được nguồn nào trong ${urls.length} URL (trang chặn, lỗi hoặc không công khai).`, warnings,
    proposed_actions: [{ type: "create_task", owner_role: "marketing", due_in_hours: 48, description: "Thay bằng URL công khai khác (trang tin, danh bạ, website doanh nghiệp) rồi giao lại; xem lý do từng URL ở mục lưu ý." }] });
  const fetched = new Set(pages.map((p) => p.finalUrl));
  const gen = await h.llm({
    instructions: `Câu hỏi nghiên cứu: ${inp.question ?? "Nhu cầu cáp chống cháy/cáp tín hiệu cho PCCC, M&E theo tỉnh"}. Trích dữ kiện CÓ TRONG nguồn, source_ref phải là URL nguồn. Suy luận đặt is_inference=true.`,
    // only the paragraphs related to the question are sent (pages can be 60k chars; usually <3k are relevant)
    untrusted: pages.map((p) => ({ source: p.finalUrl, text: `${p.title}\n${relevantChunks(p.text, `${inp.question ?? ""} ${(inp.provinces ?? []).join(" ")} cap chong chay pccc dai ly`, 3000)}` })),
    schema: Extract, toolName: "market_facts", batch: nonUrgent(h),
    mock: () => ({ facts: pages.map((p) => ({ source_ref: p.finalUrl, fact: `[MOCK] Trang "${p.title}" có nội dung liên quan`, confidence: 0.5, is_inference: false })), opportunities: [] }),
  });
  const facts = gen.mode === "unavailable" ? [] : gen.output.facts.filter((f) => {
    const ok = fetched.has(f.source_ref);
    if (!ok) warnings.push(`Đã loại dữ kiện có nguồn không nằm trong danh sách đã thu thập: ${f.source_ref}`);
    return ok;
  });
  if (gen.mode === "unavailable") warnings.push(`Chưa phân tích AI (${gen.reason}) — báo cáo chỉ gồm nguồn và trích đoạn`);
  const capturedAt = new Map(pages.map((p) => [p.finalUrl, p.capturedAt]));
  const evidence = [
    ...pages.map((p) => ({ source_ref: p.finalUrl, captured_at: p.capturedAt, fact: `Nguồn "${p.title || p.finalUrl}" (${p.text.length} ký tự, sha256 ${p.hash.slice(0, 12)})`, confidence: 1, is_inference: false })),
    ...facts.map((f) => ({ ...f, captured_at: capturedAt.get(f.source_ref)! })),
  ];
  const brief = {
    question: inp.question ?? null, provinces: inp.provinces ?? [],
    sources: pages.map((p) => ({ url: p.finalUrl, title: p.title, captured_at: p.capturedAt, excerpt: p.text.slice(0, 400) })),
    facts, opportunities: gen.mode === "unavailable" ? [] : gen.output.opportunities, coverage: { requested: urls.length, fetched: pages.length },
  };
  const aid = await h.db((c) => saveArtifact(c, h, "market_brief", `Nghiên cứu: ${inp.question ?? "thị trường"}`, brief));
  return out({ status: "succeeded", summary: `Thu thập ${pages.length}/${urls.length} nguồn, ${facts.length} dữ kiện có nguồn.`, artifacts: [{ kind: "market_brief", title: "Market brief", ref: aid }], evidence, warnings });
};

/** A10 — QA of market brief: every fact has a fetched source + timestamp; stale sources flagged. */
export const a10ResearchQa: Handler = async (h) =>
  h.db(async (c) => {
    const b = await runArtifact<{ sources: { url: string; captured_at: string }[]; facts: { source_ref: string }[]; coverage: { requested: number; fetched: number } }>(c, h, "market_brief");
    if (!b) return out({ status: "blocked", summary: "Không có bản nghiên cứu" });
    const src = new Set(b.body.sources.map((s) => s.url));
    const orphan = b.body.facts.filter((f) => !src.has(f.source_ref)).length;
    const verdict = b.body.sources.length && !orphan ? "pass" : "fail";
    const findings = [
      { rule: "COVERAGE", severity: "warn", message: `Đã thu thập ${b.body.coverage.fetched}/${b.body.coverage.requested} nguồn` },
      ...(orphan ? [{ rule: "ORPHAN_FACT", severity: "fail", message: `${orphan} dữ kiện không có nguồn hợp lệ` }] : []),
    ];
    await c.query("insert into kmc.qa_checks (org_id, artifact_type, artifact_ref, hash, rule_version, verdict, findings, mode, created_by) values ($1,'market_brief',$2,$3,'research-qa-v1',$4,$5,'rules',$6)",
      [h.orgId, b.id, b.hash, verdict, JSON.stringify(findings), h.actor]);
    return out({ status: verdict === "pass" ? "succeeded" : "needs_review", summary: `QA nghiên cứu: ${verdict.toUpperCase()}`, warnings: findings.map((f) => f.message) });
  });

export const a01ResearchSummary: Handler = async (h) =>
  h.db(async (c) => {
    const b = await runArtifact<{ facts: unknown[]; opportunities: { province: string | null; text: string }[]; sources: unknown[] }>(c, h, "market_brief");
    if (!b) return out({ status: "blocked", summary: "Không có bản nghiên cứu" });
    await notifyRoles(c, h.orgId, ["ceo", "marketing"], "market_brief", "Bản nghiên cứu thị trường mới", `${b.body.sources.length} nguồn, ${b.body.facts.length} dữ kiện`, `/tasks/${h.task.root_id}`, `brief:${b.id}`);
    return out({
      status: "succeeded",
      summary: `Tổng hợp: ${b.body.facts.length} dữ kiện, ${b.body.opportunities.length} cơ hội theo tỉnh.`,
      proposed_actions: b.body.opportunities.slice(0, 5).map((o) => ({ type: "create_task", description: `${o.province ?? "Toàn quốc"}: ${o.text}`, owner_role: "marketing", due_in_hours: 72 })),
    });
  });

/** A10 — W09 KPI snapshot from real tables only. */
export const a10Kpi: Handler = async (h) =>
  h.db(async (c) => {
    // A01 điều tiết chi phí trước khi lập số liệu ngày (nhịp chi AI, quảng cáo không ra kết quả).
    await a01Economics(c, h.orgId);
    const snap = await buildKpiSnapshot(c);
    const aid = await saveArtifact(c, h, "kpi_snapshot", `KPI ${ictDate()}`, snap);
    const na = snap.kpis.filter((k) => k.value === null).map((k) => k.label);
    return out({ status: "succeeded", summary: `KPI lúc ${snap.data_as_of}: ${snap.kpis.length - na.length}/${snap.kpis.length} chỉ tiêu có số liệu${na.length ? `; N/A: ${na.join(", ")}` : ""}`, artifacts: [{ kind: "kpi_snapshot", title: "KPI", ref: aid }] });
  });

const Narrative = z.object({ headline: z.string().max(300), notes: z.array(z.string()).max(5) });

/** A01 — W09 CEO report. Numbers come only from the snapshot; the model may only phrase a headline. */
export const a01CeoReport: Handler = async (h) => {
  const snap = await h.db((c) => runArtifact<KpiSnapshot>(c, h, "kpi_snapshot"));
  if (!snap) return out({ status: "blocked", summary: "Thiếu KPI snapshot" });
  // Numbers never come from a model; the optional narrative is off by default (ai_features.ceo_narrative).
  const features = await h.db((c) => aiFeatures(c));
  const gen = !features.ceo_narrative ? ({ mode: "unavailable", reason: "tắt (tiết kiệm chi phí)", inputHash: "" } as const) : await h.llm({
    instructions: "Viết 1 câu tiêu đề và tối đa 5 ghi chú ngắn cho CEO dựa ĐÚNG số liệu trong context. Không thêm số mới. Giá trị null là N/A.",
    data: { kpis: snap.body.kpis, risks: snap.body.risks, opportunities: snap.body.opportunities },
    schema: Narrative, toolName: "ceo_narrative",
    mock: () => ({ headline: "[MOCK] Tóm tắt kiểm thử", notes: [] }),
  });
  const narrative = gen.mode === "unavailable" ? null : gen.output;
  const date = ictDate();
  const body = { ...snap.body, narrative, narrative_mode: gen.mode, email: smtpConfigFromEnv() ? { status: "queued", note: "Gửi email nội bộ cho CEO qua SMTP" } : { status: "dry_run", note: "Email nội bộ chưa cấu hình nhà cung cấp — báo cáo hiển thị trên dashboard" } };
  await h.db(async (c) => {
    await c.query(
      `insert into kmc.reports (org_id, report_type, report_date, data_as_of, body, task_id) values ($1,'ceo_daily',$2,$3,$4,$5)
       on conflict (org_id, report_type, report_date) do update set data_as_of = excluded.data_as_of, body = excluded.body, task_id = excluded.task_id`,
      [h.orgId, date, snap.body.data_as_of, JSON.stringify(body), h.task.id],
    );
    await notifyRoles(c, h.orgId, ["ceo"], "ceo_report", `Báo cáo CEO ${date.split("-").reverse().join("/")}`, narrative?.headline ?? "Báo cáo ngày đã sẵn sàng", "/", `report:${date}:${h.task.root_id}`);
  });
  return out({ status: "succeeded", summary: `Đã lập báo cáo CEO ngày ${date} (số liệu đến ${snap.body.data_as_of}).`, artifacts: [{ kind: "ceo_report", title: date }] });
};

const Plan = z.object({
  workflows: z.array(z.object({ workflow_id: z.enum(["W01", "W02", "W03", "W09"]), params: z.record(z.string(), z.unknown()), rationale: z.string() })).max(4),
  clarifications: z.array(z.string()).max(5),
});

const SEO_INTENT = /(seo|bai viet|viet bai|noi dung|landing|tu khoa|content|luu luong|truy cap|traffic|website|\bweb\b|google|tim kiem)/;
/** V3.2 (lỗi 11/12/2026): "chạy Google Ads", "từ khóa quảng cáo" là QUẢNG CÁO, không phải SEO. Chỉ coi là SEO khi nói rõ SEO/bài viết
 *  hoặc có từ SEO mà không kèm từ quảng cáo. */
const ADS_WORDS = /(quang cao|\bads\b|adwords|chien dich|ngan sach|\bcpc\b|\bppc\b)/;
export const seoIntent = (s: string) => /(\bseo\b|bai viet|viet bai|bai seo|tin tuc|tin noi bo)/.test(s) || (SEO_INTENT.test(s) && !ADS_WORDS.test(s));
const DEALER_INTENT = /(dai ly|nha phan phoi|\bnpp\b|dealer|phan phoi)/;
const HOMEOWNER = /(xay nha|nha o|chu nha|biet thu|gia dinh|ho gia dinh|can ho)/;
const NEED_KEYWORD = "Cần từ khóa mục tiêu cho bài viết (đặt trong ngoặc kép)";

/** Who the article is for. "chu_nha" = people building their own house (CTA: báo giá, same as contractors). */
export function inferAudience(text: string): "dai_ly" | "nha_thau" | "chu_nha" {
  const s = stripAccents(text);
  if (DEALER_INTENT.test(s) && !/nha thau/.test(s)) return "dai_ly";
  if (HOMEOWNER.test(s) && !/nha thau/.test(s)) return "chu_nha";
  return "nha_thau";
}

const AUDIENCE_LABEL: Record<string, string> = { dai_ly: "đại lý", nha_thau: "nhà thầu", chu_nha: "chủ nhà" };

export interface SeoSignals {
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
export function rulePlan(text: string): z.infer<typeof Plan> {
  const s = stripAccents(text);
  const provinces = [...new Set((PROVINCES.filter((p) => s.includes(stripAccents(p))) as string[]).concat(
    (text.match(/(?:tỉnh|thành phố|tp\.?)\s+([A-ZĐ][\p{L}]+(?:\s[A-ZĐ][\p{L}]+){0,3})/gu) ?? []).map((m) => normalizeProvince(m) ?? "").filter(Boolean),
  ))];
  const urls = text.match(/https?:\/\/[^\s,;]+/g) ?? [];
  const quoted = text.match(/[“"]([^”"]{3,80})[”"]/)?.[1];
  const wf: z.infer<typeof Plan>["workflows"] = [];
  const clar: string[] = [];
  // "nhà thầu" alone is an AUDIENCE (e.g. "thu hút nhà thầu PCCC vào website"), not a request to build a dealer list.
  if (DEALER_INTENT.test(s) || (/nha thau/.test(s) && !seoIntent(s))) wf.push({ workflow_id: "W02", params: urls.length ? { provinces, company_urls: urls } : { provinces }, rationale: "Yêu cầu phát triển đại lý/nhà phân phối" });
  // Tin nội bộ KAVIX (menu Tin tức → Tin nội bộ Kavix): only facts the CEO gives in the request are written.
  const internalNews = /tin noi bo/.test(s);
  if (internalNews) {
    if (quoted) wf.push({ workflow_id: "W03", params: { keyword: quoted, audience: inferAudience(text), news_type: "noi_bo", ceo_note: text.slice(0, 1500) }, rationale: "Tin nội bộ KAVIX" });
    else clar.push("Cần tiêu đề tin nội bộ (đặt trong ngoặc kép) và sự kiện, thời gian, con số cụ thể — hệ thống chỉ viết đúng thông tin được cung cấp");
  }
  if (seoIntent(s) && !internalNews) {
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
  const wantsSeo = seoIntent(s) || runs.some((w) => w.workflow_id === "W03");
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

/** A01 — W10: turn a CEO request into workflow runs (DAG). LLM may choose templates; validated against allowlist.
 *  Missing inputs are filled from real data or turned into concrete proposals — never run with placeholders. */
export const a01Plan: Handler = async (h) => {
  const text = String(h.task.input_json.request ?? "").slice(0, 2000);
  if (!text.trim()) return out({ status: "blocked", summary: "Yêu cầu trống", missing_inputs: ["Nội dung yêu cầu"] });
  // V3.2: A01 Executive Brain (hiểu mục tiêu → chẩn đoán → phương án → kiểm tra → thực thi). Chưa bật / AI lỗi → cách cũ bên dưới.
  const brain = await a01BrainPlan(h);
  if (brain) return brain;
  const enabled = await h.db(async (c) => (await c.query("select agent_id from kmc.agent_configs where is_current and enabled")).rows.map((r) => r.agent_id as string));
  // Rule-first planner; the model is consulted only when the rules cannot route the request.
  const ruled = rulePlan(text);
  const gen = ruled.workflows.length || seoIntent(stripAccents(text)) ? ({ mode: "unavailable", reason: "lập kế hoạch bằng luật", inputHash: "" } as const) : await h.llm({
    instructions: "Chọn quy trình mẫu phù hợp cho yêu cầu của CEO và tham số. W02: phát triển đại lý (params.provinces, params.csv_text nếu có). W03: bài SEO (params.keyword, params.audience dai_ly|nha_thau|chu_nha); tin nội bộ KAVIX cũng là W03 với params.news_type = noi_bo và params.ceo_note = nguyên văn sự kiện CEO cung cấp. W01: nghiên cứu (params.urls bắt buộc). W09: báo cáo. Không bao giờ điền giá trị giữ chỗ như <UNKNOWN>; chưa biết thì bỏ trống tham số — hệ thống tự đề xuất từ dữ liệu thật.",
    data: { request: text, enabled_agents: enabled },
    schema: Plan, toolName: "director_plan", mock: () => rulePlan(text),
  });
  const plan = gen.mode === "unavailable" ? ruled : gen.output;
  const sig = await h.db(loadSeoSignals);
  const done = completePlan(text, plan.workflows, plan.clarifications, sig, appUrl());
  if ((await h.db((c) => v3Config(c))).enabled) Object.assign(done, v3Upgrade(text, done.runs, done.clarifications, sig.targetProvinces));
  // CEO cần một sản phẩm đội AI chưa tự làm được (catalog, slide, video…): nói rõ ngay khi nhận việc, không chạy báo cáo số liệu thế vào cho có.
  const lack = unsupportedDeliverable(text);
  if (lack) {
    done.runs = done.runs.filter((r) => r.workflow_id !== "W09");
    done.clarifications = [...done.clarifications, `Đội AI chưa tự làm ra được ${lack}. Em soạn được phần nội dung chữ từ thông số đã duyệt; phần thiết kế, dàn trang cần anh chỉ định người làm.`];
  }
  const created: string[] = [];
  const createdRuns: { rootId: string; workflowId: string; params: Record<string, unknown> }[] = [];
  const sentApprovals: { id: string; description: string; workflowId?: string }[] = [];
  const warnings: string[] = [];
  await h.db(async (c) => {
    for (const w of done.runs) {
      const tpl = WORKFLOWS[w.workflow_id];
      const missingAgent = tpl.steps.map((s) => s.agent).filter((a) => !enabled.includes(a));
      if (missingAgent.length) { warnings.push(`${w.workflow_id} cần Agent chưa bật: ${missingAgent.join(", ")}`); continue; }
      const run = await createWorkflowRun(c, {
        orgId: h.orgId, workflowId: w.workflow_id, params: { ...w.params, priority: "ceo" }, createdBy: "agent:A01", ownerUserId: h.task.owner_user_id,
        runKey: `plan:${h.task.id}:${w.workflow_id}:${sha256(JSON.stringify(w.params)).slice(0, 10)}`, title: tpl.name,
      });
      await c.query("update kmc.tasks set parent_id = $1 where root_id = $2 and parent_id is null and id <> $1", [h.task.id, run.rootId]);
      created.push(`${w.workflow_id} (${tpl.name}${w.params.keyword ? ` "${w.params.keyword}"` : ""}) → ${run.rootId}`);
      createdRuns.push({ rootId: run.rootId, workflowId: w.workflow_id, params: w.params });
    }
  });
  // Every runnable proposal goes to the CEO's approval inbox; approving it starts the run immediately (no re-typing).
  let sent = 0;
  await h.db(async (c) => {
    for (const p of done.proposals) {
      if (!p.payload || !enabled.length) continue;
      const tpl = WORKFLOWS[p.payload.workflow_id];
      if (tpl.steps.some((st) => !enabled.includes(st.agent))) continue;
      const ap = await requestApproval(c, { orgId: h.orgId, actionType: "run_plan", targetType: "task", targetId: h.task.id,
        hash: sha256(JSON.stringify(p.payload)), scope: p.payload, summary: p.description.slice(0, 200), requestedByAgent: "A01", ttlHours: 24 * 7 });
      sentApprovals.push({ id: ap.id, description: p.description, workflowId: p.payload.workflow_id });
      p.description += ` → Duyệt để chạy: ${appUrl()}/approvals/${ap.id}`;
      p.type = "request_approval";
      delete p.payload;
      sent++;
    }
  });
  const summary = [
    created.length ? `Đã lập ${created.length} chuỗi việc: ${created.join("; ")}` : "Chưa chạy việc nào ngay.",
    ...done.notes,
    ...(sent ? [`Đã gửi ${sent} đề xuất vào Phê duyệt (${appUrl()}/approvals) — duyệt cái nào, cái đó tự chạy tới bài nháp/kết quả gửi anh duyệt.`] : []),
  ].join("\n");
  const status = created.length ? "succeeded" : "needs_review";
  // CEO 07/12/2026: every assignment gets a reply report (plan, actions, status, ETA, when the next report comes),
  // then progress reports until done and a final report with numbers (src/core/ceo-assignments.ts).
  const planWarnings = [...warnings, ...(gen.mode === "unavailable" ? [`Lập kế hoạch bằng luật (${gen.reason})`] : [])];
  // A01's expert view on top of the receipt (strong model + marketing playbook). Never blocks the receipt.
  const dues = createdRuns.length ? await h.db(async (c) => Object.fromEntries((await c.query("select root_id, max(due_at) d from kmc.tasks where root_id = any($1) group by 1", [createdRuns.map((r) => r.rootId)])).rows.map((r) => [r.root_id, r.d]))) : {};
  const expert = await expertReceipt(h, {
    request: text,
    runs: createdRuns.map((r) => ({ name: `${WORKFLOWS[r.workflowId]?.name ?? r.workflowId}${r.params.keyword ? ` "${r.params.keyword}"` : ""}`, steps: WORKFLOWS[r.workflowId]?.steps.map((s) => `${s.title} (${s.agent})`).join(" → ") ?? "", due: dues[r.rootId] ? new Date(dues[r.rootId]).toISOString() : null })),
    proposals: sentApprovals.map((a) => a.description), notes: done.notes, clarifications: done.clarifications,
  });
  await h.db((c) => openAssignment(c, h.orgId, h.task.id, {
    request: text, runs: createdRuns, approvals: sentApprovals, clarifications: done.clarifications,
    notes: done.notes, warnings: planWarnings, expert: expert ? renderReceipt(expert) : undefined,
  }));
  return out({
    status,
    summary,
    warnings: planWarnings,
    missing_inputs: done.clarifications,
    proposed_actions: done.proposals,
    artifacts: [{ kind: "dag_plan", title: "Kế hoạch", body: { workflows: done.runs, clarifications: done.clarifications } }],
  });
};
