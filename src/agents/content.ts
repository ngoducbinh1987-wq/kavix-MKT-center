import { z } from "zod";
import type { PoolClient } from "pg";
import { out, saveArtifact, runArtifact, aiFeatures, nonUrgent, type Handler, type HandlerCtx } from "./ctx";
import { runQaRules } from "@/core/qa/rules";
import { retrieveKnowledge, similarTopic, terms } from "@/core/ai/context";
import { addVersion, createContentItem, latestVersion, loadClaims, runContentQa } from "@/core/content";
import { isClaimUsable, extractUrls, type ApprovedClaim, type Finding } from "@/core/qa/rules";
import { a01Publish, liveEnabled, liveGate, requestPublish } from "@/core/publish";
import { stripAccents } from "@/lib/util";
import { appUrl } from "@/core/mailer";
import { applyReferences, calcErrors, EXPERT_PASS_SCORE, EXPERT_REVIEW, EXPERT_STANDARD, EXPERT_WRITING, stripReferences, type DepthProfile, type ResearchPack } from "@/core/expert";
import { loadSeoSignals, proposeSeoKeywords } from "./research_director";
import { activeLessons } from "@/core/engine/learning";
import { conflictFindings, openConflicts } from "@/core/catalog/v3";
import { performanceLessons } from "@/core/performance";
import { classifyPillar, pillarsByDeficit, recentMix, readerGroup, takePlanItem, PILLARS, READER_LABEL, TOPIC_BANK, articleTag, type Pillar, type ReaderGroup } from "@/core/pillars";

interface InventoryPage { url: string; title: string }
async function inventory(c: PoolClient): Promise<{ urls: string[]; pages: InventoryPage[] }> {
  const v = (await c.query("select value from kmc.org_settings where key = 'site_inventory'")).rows[0]?.value ?? {};
  return { urls: v.urls ?? [], pages: v.pages ?? [] };
}

export function classifyIntent(k: string): "transactional" | "commercial" | "informational" {
  const s = stripAccents(k);
  if (/(gia|bao gia|mua|dai ly|nha phan phoi|ban si|o dau)/.test(s)) return "transactional";
  if (/(la gi|\bgi\b|cach|huong dan|tai sao|vi sao|nhu the nao|ra sao|bao nhieu|co nen|khac nhau|so sanh|tieu chuan|checklist|kinh nghiem)/.test(s)) return "informational";
  return "commercial";
}

const TECH_TOPIC = /(ph\s?\d{2,3}|chong chay|iec|en\s?50200|tieu chuan|chung nhan|f\s?120|f\s?30|lszh|chong nhieu|silicone|bs\s?\d)/;

export interface ContentBrief {
  keyword: string;
  intent: string;
  audience: string;
  product_sku: string | null;
  target_url: string | null;
  cta: { text: string; url: string | null };
  outline: string[];
  approved_claims: { id: string; code: string; statement: string }[];
  pending_claims: string[];
  cannibalization: string[];
  /** Instruction typed by the CEO when approving this article (overrides style choices, never the claim rules). */
  ceo_note?: string | null;
  /** Existing pages/articles close to this topic: A04 must take a different angle, may link to the pages. */
  related?: string[];
  internal_links?: { title: string; url: string }[];
  /** CEO 14/12/2026: trụ cột (dòng sản phẩm) và nhóm người đọc của bài. */
  pillar?: Pillar | null; pillar_label?: string | null; reader?: ReaderGroup | null; reader_label?: string | null;
}

const BriefOutline = z.object({ outline: z.array(z.string()).min(3).max(10), notes: z.string().optional() });

/** A03 — content brief with real target URLs only. */
export const a03Brief: Handler = async (h) => {
  const inp = h.task.input_json as { keyword?: string; audience?: string; product_sku?: string; target_url?: string; intent?: string; ceo_note?: string };
  let keyword = (inp.keyword ?? "").trim();
  let audience = inp.audience ?? "nha_thau";
  const picked: string[] = [];
  let pillar: Pillar | null = null;
  const ceoTopic = (inp as { priority?: string }).priority === "ceo" || !!inp.ceo_note;
  if (!keyword) {
    // CEO 14/12/2026: lấy chủ đề từ kế hoạch tháng CEO đã duyệt trước; không có thì tự chọn trong đúng trụ cột đang thiếu (60/20/20).
    const fromPlan = await h.db((c) => takePlanItem(c, h.orgId, h.task.root_id));
    if (fromPlan) {
      keyword = fromPlan.keyword; audience = inp.audience ?? fromPlan.audience; pillar = fromPlan.pillar;
      picked.push(`A03 lấy chủ đề từ kế hoạch tháng CEO đã duyệt: "${keyword}" (${PILLARS[fromPlan.pillar].label}).`);
    }
  }
  if (!keyword) {
    // Proactive: choose the keyword from real search data / approved product lines instead of stopping.
    const sig = await h.db(loadSeoSignals);
    const order = pillarsByDeficit(await h.db((c) => recentMix(c)));
    const p0 = proposeSeoKeywords(String((inp as { request?: string }).request ?? ""), sig);
    // Chỉ nhận từ khóa đúng trụ cột, ưu tiên trụ cột đang thiếu nhiều nhất; không có thì lấy từ ngân hàng chủ đề của trụ cột đó.
    const inPillar = (k: string, pl: Pillar) => classifyPillar(k) === pl;
    const taken = (k: string) => sig.existingKeywords.some((x) => similarTopic(x, k));
    let chosen: { keyword: string; audience: string; source: string } | null = null;
    for (const pl of order) {
      const c1 = [p0.run, ...p0.alternatives].find((x) => x && inPillar(x.keyword, pl) && !taken(x.keyword));
      const c2 = TOPIC_BANK.find((t) => t.pillar === pl && !taken(t.keyword));
      const hit = c1 ? { keyword: c1.keyword, audience: c1.audience === "chu_nha" ? "nha_thau" : c1.audience, source: c1.source } : c2 ? { keyword: c2.keyword, audience: c2.audience, source: "ngân hàng chủ đề theo dòng sản phẩm" } : null;
      if (hit) { chosen = hit; pillar = pl; break; }
    }
    const p = chosen ? { run: chosen, alternatives: p0.alternatives, notes: p0.notes } : { run: null, alternatives: p0.alternatives, notes: p0.notes };
    if (!p.run) {
      return out({ status: "blocked", summary: `Chưa có từ khóa và chưa chọn được từ khóa viết được ngay. ${p.notes.join(" ")}`.trim(), missing_inputs: ["Từ khóa mục tiêu"],
        proposed_actions: p.alternatives.map((a) => ({ type: "create_task", owner_role: "ceo", due_in_hours: 72, description: `Viết bài SEO "${a.keyword}" — ${a.source}.` })) });
    }
    keyword = p.run.keyword;
    audience = inp.audience ?? p.run.audience;
    picked.push(`A03 tự chọn từ khóa "${keyword}" (${p.run.source}) — trụ cột đang thiếu: ${PILLARS[pillar!].label}.`);
  }
  // Hàng rào trụ cột: bài phải gắn 1 dòng sản phẩm + 1 nhóm người đọc. Chủ đề CEO tự giao thì vẫn viết, ghi cảnh báo.
  pillar = pillar ?? classifyPillar(`${keyword} ${inp.product_sku ?? ""}`);
  if (!pillar && !ceoTopic) {
    return out({ status: "blocked", summary: `Chủ đề "${keyword}" không gắn được với dòng sản phẩm KAVIX nào (F120/PCCC, CTRL/BMS, HOMESAFE/nhà máy) — không viết để tránh lạc khỏi nội dung cốt lõi.`,
      warnings: ["CEO 14/12/2026: mỗi bài phải gắn 1 dòng sản phẩm và 1 nhóm người đọc"],
      proposed_actions: [{ type: "update_brief", owner_role: "marketing", due_in_hours: 48, description: `Đổi từ khóa "${keyword}" sang chủ đề đúng dòng sản phẩm, hoặc CEO giao chủ đề này trực tiếp.` }] });
  }
  if (audience === "chu_nha") audience = "nha_thau";
  const reader = pillar ? readerGroup(audience, pillar) : null;
  if (!pillar) picked.push(`Chủ đề CEO giao "${keyword}" không thuộc trụ cột nào — vẫn viết theo yêu cầu CEO.`);
  const intent = inp.intent ?? classifyIntent(keyword);

  const prep = await h.db(async (c) => {
    const inv = await inventory(c);
    const claims = await loadClaims(c);
    const sku = inp.product_sku ?? null;
    const usable = claims.filter((cl) => isClaimUsable(cl, sku) && (!sku || cl.product_sku === sku || cl.product_sku === null));
    const pending = claims.filter((cl) => cl.status === "pending" && (!sku || cl.product_sku === sku)).map((cl) => cl.code);
    const nk = stripAccents(keyword);
    const same = (await c.query("select i.id, i.keyword, i.title from kmc.content_items i left join kmc.tasks t on t.id = i.task_id where i.status <> 'cancelled' and i.keyword is not null and t.root_id is distinct from $1", [h.task.root_id])).rows
      .filter((r) => stripAccents(r.keyword) === nk).map((r) => `Đã có nội dung cùng từ khóa: "${r.title}" (${r.id})`);
    const pageHits = inv.pages.filter((p) => stripAccents(p.title).includes(nk)).map((p) => `Trang hiện có trùng chủ đề: ${p.title} — ${p.url}`);
    const near = (await c.query("select distinct i.title, i.keyword from kmc.content_items i join kmc.tasks t on t.id = i.task_id where i.status <> 'cancelled' and i.keyword is not null and t.root_id <> $1", [h.task.root_id])).rows
      .filter((r) => stripAccents(r.keyword) !== nk && similarTopic(r.keyword, keyword)).map((r) => r.title as string);
    const kt = new Set(terms(keyword));
    const scored = inv.pages.map((p) => ({ p, s: terms(p.title).filter((t) => kt.has(t)).length })).filter((x) => x.s >= 2).sort((a, b) => b.s - a.s);
    return { inv, usable, pending, cann: [...same, ...pageHits], sku, features: await aiFeatures(c),
      related: [...near, ...scored.filter((x) => similarTopic(x.p.title, keyword)).map((x) => `${x.p.title} — ${x.p.url}`)].slice(0, 6),
      links: scored.slice(0, 5).map((x) => ({ title: x.p.title.replace(/^Bài:\s*/, ""), url: x.p.url })) };
  });
  const pick = (re: RegExp) => prep.inv.urls.find((u) => re.test(u)) ?? null;
  const cta0 = audience === "dai_ly"
    ? { text: "Đăng ký làm đại lý KAVIX", url: pick(/hop-tac-dai-ly/) }
    : { text: "Nhận báo giá KAVIX", url: pick(/bao-gia/) ?? pick(/lien-he/) };
  // V2.2: gắn mã đo của chiến dịch SEO đang chạy vào link CTA → lead từ form được gắn đúng chiến dịch (đo Campaign → Lead → Doanh thu).
  const camp = await h.db(async (c) => (await c.query("select utm_campaign from kmc.campaigns where status = 'active' and channel = 'seo' and utm_campaign is not null order by created_at desc limit 1")).rows[0]?.utm_campaign as string | undefined);
  const cta = { ...cta0, url: withArticleTag(withUtm(cta0.url, camp), keyword) };
  let target = inp.target_url ?? null;
  const warnings: string[] = [];
  if (target && !prep.inv.urls.includes(target)) warnings.push(`URL đích ${target} không có trong danh mục trang đã xác minh`);
  if (!target && prep.sku) target = prep.inv.pages.find((p) => stripAccents(p.title).includes(stripAccents(prep.sku!.split("-")[0])))?.url ?? null;

  let outline: string[];
  // Rule-first: the outline comes from a template; AI outline only when explicitly enabled (ai_features.brief_outline).
  const gen = !prep.features.brief_outline
    ? ({ mode: "unavailable", reason: "dàn ý mẫu (tiết kiệm chi phí)", inputHash: "" } as const)
    : await h.llm({
    instructions: `Lập dàn ý (5–8 mục) cho bài viết tiếng Việt về "${keyword}", ý định tìm kiếm ${intent}, đối tượng ${audience}. Mục cuối là CTA "${cta.text}". Chỉ dùng claim trong approved_claims nếu cần nêu thông số.`,
    data: { approved_claims: prep.usable.map((x) => ({ id: x.id, statement: x.statement })) },
    schema: BriefOutline, toolName: "content_outline",
    mock: () => ({ outline: [`${keyword}: khái niệm và bối cảnh sử dụng`, "Tiêu chí lựa chọn cho công trình", "Lỗi thường gặp khi chọn và thi công", "Cách kiểm tra hồ sơ sản phẩm", cta.text] }),
  });
  if (gen.mode === "unavailable") {
    outline = intent === "informational"
      ? [`${keyword} là gì`, "Khi nào cần dùng", "Tiêu chí chọn đúng", "Lỗi thường gặp", "Câu hỏi thường gặp", cta.text]
      : [`Nhu cầu: ${keyword}`, "Dòng sản phẩm KAVIX phù hợp", "Hồ sơ kỹ thuật cung cấp kèm", "Quy trình báo giá / làm đại lý", cta.text];
    warnings.push(`Dàn ý theo mẫu (${gen.reason})`);
  } else outline = gen.output.outline;

  const brief: ContentBrief = {
    keyword, intent, audience, product_sku: prep.sku, target_url: target, cta, outline,
    approved_claims: prep.usable.map((x) => ({ id: x.id, code: x.code, statement: x.statement })),
    pending_claims: prep.pending, cannibalization: prep.cann,
    ceo_note: inp.ceo_note ?? null, related: prep.related, internal_links: prep.links,
    pillar, pillar_label: pillar ? PILLARS[pillar].label : null, reader: reader, reader_label: reader ? READER_LABEL[reader] : null,
  };
  const aid = await h.db((c) => saveArtifact(c, h, "content_brief", `Brief: ${keyword}`, brief));
  const missing = [];
  if (!cta.url) missing.push("URL trang báo giá/đăng ký đại lý trong danh mục trang");
  return out({
    status: prep.cann.length ? "needs_review" : "succeeded",
    summary: `Brief "${keyword}" — intent ${intent}, CTA "${cta.text}", ${prep.usable.length} claim đã duyệt, ${prep.pending.length} claim chờ duyệt.${prep.cann.length ? " Có nguy cơ trùng chủ đề — cần người xem." : ""}`,
    artifacts: [{ kind: "content_brief", title: brief.keyword, ref: aid }],
    warnings: [...picked, ...warnings, ...prep.cann], missing_inputs: missing,
  });
};

const CalcList = z.array(z.object({ label: z.string().optional(), expression: z.string(), result: z.number() }));
const Draft = z.object({
  // Lengths are tidied in code (cleanDraft): a meta title 3 characters too long must not throw away a paid article.
  title: z.string().min(10),
  meta_title: z.string().optional(),
  meta_description: z.string().optional(),
  slug: z.string().optional(),
  body_markdown: z.string().min(300),
  claim_ids: z.array(z.string()).optional(),
  calcs: CalcList.optional(),
});

const cutAt = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n + 1).replace(/\s+\S*$/, "").replace(/[\s,;:–-]+$/, ""));

/** Model output → publishable fields: sane lengths, ASCII slug, no H1 repeating the title (WordPress already prints it). */
export function cleanDraft(d: z.infer<typeof Draft>, keyword: string) {
  const title = cutAt(d.title.trim(), 120);
  return {
    title,
    meta_title: cutAt((d.meta_title?.trim() || title), 65),
    meta_description: cutAt((d.meta_description ?? "").trim(), 158),
    slug: slugify(d.slug || keyword),
    body_markdown: d.body_markdown.trim().replace(/^#\s+[^\n]+\n+/, ""),
    claim_ids: d.claim_ids ?? [],
  };
}

/** Rules for every text a customer will read. The agents' working rules (claim, suy luận, thiếu dữ liệu…) must not leak into it. */
export const PUBLIC_WRITING = `ĐÂY LÀ BÀI ĐĂNG CÔNG KHAI cho khách hàng đọc trên kavix.vn:
- Không nhắc quy trình nội bộ: không viết "claim", "SKU đã duyệt", "nội dung đã duyệt", "theo hồ sơ đã duyệt", "suy luận", "thiếu dữ liệu", "cần xác minh", "ghi chú nguồn dữ liệu", "brief". Điều chưa chắc thì BỎ, không viết ghi chú giải thích.
- Kết quả thử nghiệm chỉ nêu cho đúng mã sản phẩm ghi trong claim, không suy rộng sang mã, tiết diện hoặc dòng khác; gọi là "kết quả thử nghiệm", không gọi là "chứng nhận".`;

/** Claim wording as a customer may read it: without the registry's own remarks ("thông số thiết kế theo spec v1"). */
export const publicClaim = (s: string) => s.replace(/\s*\([^()]*spec v\d+[^()]*\)/gi, "");

/** Approved claims whose product code the text mentions. Writers often forget to list the id, and then the rules delete a true sentence. */
export function claimsMentioned(text: string, claims: ApprovedClaim[]): string[] {
  return claims.filter((c) => (c.statement.match(/\b[A-Z]{1,4}\d{2,4}-[A-Z0-9]{4,}\b/g) ?? []).some((code) => text.includes(code))).map((c) => c.id);
}

export function slugify(s: string): string {
  return stripAccents(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70);
}

function skeletonDraft(b: ContentBrief, claims: ApprovedClaim[]) {
  const lines = [`# ${b.keyword}`, "", `> Bản khung do hệ thống lập (chế độ không dùng AI). Marketing cần viết thêm nội dung chi tiết trước khi gửi duyệt.`, ""];
  b.outline.forEach((o, i) => {
    lines.push(`## ${i + 1}. ${o}`, "");
    if (i === 1 && claims.length) {
      lines.push("Kết quả thử nghiệm:", "");
      for (const cl of claims) lines.push(`- ${cl.statement}`);
      lines.push("");
    }
  });
  lines.push(`**${b.cta.text}**${b.cta.url ? `: [${b.cta.text}](${b.cta.url})` : ""}`);
  const body = lines.join("\n");
  return { title: b.keyword.charAt(0).toUpperCase() + b.keyword.slice(1), meta_title: b.keyword.slice(0, 65), meta_description: `${b.keyword}: tiêu chí lựa chọn, hồ sơ kỹ thuật và cách nhận báo giá KAVIX.`.slice(0, 160), slug: slugify(b.keyword), body_markdown: body, claim_ids: claims.map((x) => x.id) };
}

async function contentItemForRun(c: PoolClient, h: HandlerCtx) {
  return (await c.query("select i.* from kmc.content_items i join kmc.tasks t on t.id = i.task_id where t.root_id = $1 order by i.created_at limit 1", [h.task.root_id])).rows[0] ?? null;
}

/** A04 — draft. Technical topics without approved claims are BLOCKED (T15). */
export const a04Draft: Handler = async (h) => {
  const prep = await h.db(async (c) => {
    const brief = await runArtifact<ContentBrief>(c, h, "content_brief");
    const claims = await loadClaims(c);
    const research = await runArtifact<ResearchPack>(c, h, "article_research");
    return { brief, claims, research: research?.body ?? null };
  });
  if (!prep.brief) return out({ status: "blocked", summary: "Không có brief", missing_inputs: ["Content brief từ A03"] });
  const b = prep.brief.body;
  const usable = prep.claims.filter((cl) => b.approved_claims.some((x) => x.id === cl.id) && isClaimUsable(cl, b.product_sku));
  const technical = !!b.product_sku || TECH_TOPIC.test(stripAccents(b.keyword));
  if (technical && !usable.length) {
    // Do not just stop: say exactly what would unblock this draft, with links (it re-runs by itself once a claim is approved).
    const base = appUrl();
    const fix = await h.db(async (c) => ({
      pending: (await c.query(
        `select cl.code, p.sku, (select a.id from kmc.approvals a where a.target_id = cl.id and a.status = 'pending' order by a.created_at desc limit 1) as approval_id
           from kmc.claims cl left join kmc.products p on p.id = cl.product_id where cl.status = 'pending' order by cl.created_at limit 5`)).rows,
      otherSkus: [...new Set(prep.claims.filter((cl) => isClaimUsable(cl, null) && cl.product_sku && cl.product_sku !== b.product_sku).map((cl) => cl.product_sku as string))],
    }));
    const proposals: { type: string; description: string; owner_role: string; due_in_hours: number }[] = [];
    for (const pc of fix.pending) {
      proposals.push({ type: "request_approval", owner_role: "ceo", due_in_hours: 24,
        description: `Duyệt claim ${pc.code}${pc.sku ? ` (${pc.sku})` : ""}${pc.approval_id ? `: ${base}/approvals/${pc.approval_id}` : ""} — duyệt xong bài này tự chạy lại.` });
    }
    if (b.product_sku && fix.otherSkus.length) {
      proposals.push({ type: "update_brief", owner_role: "marketing", due_in_hours: 48,
        description: `Viết cho mã đã có claim duyệt thay vì ${b.product_sku}: ${fix.otherSkus.join(", ")}.` });
    }
    if (!fix.pending.length) {
      proposals.push({ type: "flag_for_review", owner_role: "technical", due_in_hours: 72,
        description: `Kỹ thuật nhập phiếu thử nghiệm / datasheet cho ${b.product_sku ?? `chủ đề "${b.keyword}"`} rồi đề xuất claim ở Kho kiến thức: ${base}/knowledge` });
    }
    return out({
      status: "blocked",
      summary: `Bài "${b.keyword}" là chủ đề kỹ thuật nhưng chưa có claim nào được duyệt${b.product_sku ? ` cho ${b.product_sku}` : ""} — chưa viết để tránh nêu thông số/tiêu chuẩn chưa kiểm chứng.${fix.pending.length ? ` Có ${fix.pending.length} claim đang chờ duyệt.` : ""}`,
      missing_inputs: [`Claim kỹ thuật đã duyệt cho ${b.product_sku ?? `"${b.keyword}"`} (datasheet / biên bản thử nghiệm / chứng nhận)`],
      proposed_actions: proposals,
    });
  }
  // Minimal context: brief fields + approved claims (stable prefix → prompt cache) + top-3 approved knowledge chunks (RAG).
  const ctx = await h.db(async (c) => ({
    knowledge: await retrieveKnowledge(c, b.keyword, b.product_sku, 3, 900, "content"),
    inv: (await c.query("select value from kmc.org_settings where key = 'site_inventory'")).rows[0]?.value ?? {},
  }));
  const briefIn = await h.db(async (c) => (await c.query("select input_json->>'news_type' as t, input_json->>'benchmark' as b from kmc.tasks where root_id = $1 and step_key = 'brief' order by created_at limit 1", [h.task.root_id])).rows[0] ?? {}) as { t?: string | null; b?: string | null };
  const newsType = briefIn.t ?? null;
  const benchmark = briefIn.b === "true";
  const lessons = await h.db((c) => activeLessons(c, "workflow:W03"));
  const readerLessons = await h.db((c) => performanceLessons(c, "website"));
  const internal = newsType === "noi_bo";
  const claimsBlock = usable.map((x) => `- [${x.id}] ${publicClaim(x.statement)}${x.standard_ref ? ` (${x.standard_ref})` : ""}`).join("\n");
  const allowedLinks = [...new Set([b.cta.url, b.target_url, ...(b.internal_links ?? []).map((l) => l.url)].filter(Boolean) as string[])];
  // Every article except internal news is written to the expert standard (CEO 07/12/2026), from A02's research.
  const pack = prep.research;
  const expert = !internal && !!pack?.sources.length;
  const profile: DepthProfile = b.audience === "dai_ly" ? "business" : "technical";
  const expertMeta = (body: string, refs: { n: number; title: string; url: string | null }[], calcs: z.infer<typeof CalcList> | undefined) => (expert && body
    ? { standard: EXPERT_STANDARD, depth_profile: profile, references: refs, cited_standards: pack!.standards.map((s) => s.code), calc_errors: calcErrors(calcs) } : {});
  const finish = (raw: z.infer<typeof Draft>) => {
    const d = cleanDraft(raw, b.keyword);
    d.claim_ids = [...new Set([...d.claim_ids, ...claimsMentioned(d.body_markdown, usable)])];
    if (!expert) return { ...d, references: [] as { n: number; title: string; url: string | null }[] };
    const r = applyReferences(d.body_markdown, pack!.sources);
    return { ...d, body_markdown: r.body, references: r.references };
  };
  const gen = await h.llm<z.infer<typeof Draft>>({
    staticContext: `CLAIM ĐÃ DUYỆT (chỉ được dùng các câu này, ghi đúng id):\n${claimsBlock || "(không có)"}`,
    instructions: `Viết bài tiếng Việt (markdown, ${expert ? (profile === "technical" ? "1.800–2.600 từ" : "1.200–1.800 từ") : "800–1200 từ"}) theo brief. Thông tin sản phẩm KAVIX chỉ dùng claim đã duyệt ở trên, ghi đúng id vào claim_ids (id chỉ nằm ở claim_ids, không viết trong bài).${expert ? "" : " Không nêu tiêu chuẩn/chứng nhận nào khác."} Không nêu giá/chiết khấu/thời gian giao hàng. Không dùng từ tuyệt đối. Chỉ dùng link trong allowed_links. Kết thúc bằng CTA.
${PUBLIC_WRITING}${expert ? `\n${EXPERT_WRITING}` : ""}
Chất lượng:
${b.pillar_label ? `- TRỤ CỘT: bài thuộc dòng ${b.pillar_label}, viết cho ${b.reader_label}. Ví dụ, tình huống và phần sản phẩm bám đúng dòng và nhóm người đọc này; không lan sang dòng sản phẩm hoặc nhóm khách khác.\n` : ""}${expert && pack?.serp && (pack.serp.questions.length || pack.serp.gaps.length) ? `- research.serp là các bài đang đứng đầu Google cho từ khóa này: bài phải trả lời các câu trong serp.questions và lấp các chỗ thiếu trong serp.gaps để hơn các bài đó. Không chép, không lấy số liệu từ các bài này, không đổi chủ đề.\n` : ""}- outline chỉ là gợi ý. Tự lập dàn ý riêng cho đúng câu hỏi của người tìm; không dùng khuôn "Nhu cầu – Dòng sản phẩm – Hồ sơ – Quy trình báo giá" lặp giữa các bài.
- Kiến thức ngành phổ thông, đúng và ổn định (ví dụ PVC cháy sinh khí HCl, cách đi tuyến cáp) được viết thẳng, không cần claim. Chỉ thông số, kết quả thử nghiệm, chứng nhận của sản phẩm KAVIX mới phải lấy từ claim hoặc knowledge.
- Nói về sản phẩm KAVIX gọn trong một mục; không nhắc lại số phiếu thử nghiệm nhiều lần.
- Đoạn mở đầu (2–3 câu) trả lời thẳng điều người tìm "${b.keyword}" cần biết, có từ khóa. Từ khóa có ở tiêu đề, đoạn mở đầu và một thẻ ##. Không dùng thẻ # trong thân bài.
- Người đọc là kỹ sư, nhà thầu: viết đủ sâu kỹ thuật, bám đúng từ khóa. Chỉ chia theo loại mạch khi từ khóa bao gồm nhiều loại mạch. Chỉ nêu con số khi chắc chắn là kiến thức chuẩn của ngành.
- Cụ thể, dùng được ngay tại công trình: tình huống, tiêu chí chọn, bước kiểm tra, lỗi hay gặp. Cấm câu chung chung đúng với mọi sản phẩm.
- Có ít nhất một bảng hoặc danh sách so sánh, và mục "Câu hỏi thường gặp" 3–4 câu.
- Gắn 2–3 link nội bộ phù hợp từ allowed_links (internal_links có tiêu đề trang).
${lessons.length ? `- BÀI HỌC TỪ LỖI QA TRƯỚC ĐÂY (bắt buộc tránh): ${lessons.join("; ")}.\n` : ""}${readerLessons.length ? `- BÀI HỌC TỪ SỐ LIỆU NGƯỜI ĐỌC các bài đã đăng (làm theo khi phù hợp chủ đề; không được trái quy tắc claim và quy tắc ở trên): ${readerLessons.join("; ")}.\n` : ""}${internal ? `- ĐÂY LÀ TIN NỘI BỘ KAVIX (chuyên mục "Tin nội bộ Kavix"): 300–600 từ, giọng tin tức. Chỉ viết sự kiện, thời gian, địa điểm, tên người, con số có trong YÊU CẦU CỦA CEO; không thêm chi tiết nào khác, không bịa trích dẫn. Bỏ qua yêu cầu về độ sâu kỹ thuật, bảng so sánh và mục câu hỏi thường gặp ở trên.\n` : ""}${b.related?.length ? `- Đã có các nội dung gần chủ đề (related): chọn góc khác, không lặp lại.\n` : ""}- meta_title 50–65 ký tự; meta_description 120–155 ký tự.${b.ceo_note ? `\nYÊU CẦU CỦA CEO cho bài này (làm theo, trừ khi trái quy tắc claim): ${b.ceo_note}` : ""}`,
    data: { keyword: b.keyword, intent: b.intent, audience: b.audience, outline: b.outline, cta: b.cta, target_url: b.target_url, allowed_links: allowedLinks, internal_links: b.internal_links ?? [], related: b.related ?? [], knowledge: ctx.knowledge.map((k) => ({ source: k.source_ref, text: k.text })), ...(expert ? { research: pack } : {}) },
    // a 2.000-word article takes longer than a synchronous call may wait → Batch (no timeout, half price)
    schema: Draft, toolName: "content_draft", batch: expert || nonUrgent(h), ...(expert ? { deep: true, maxTokens: 26_000, timeoutMs: 150_000 } : {}), noCache: benchmark || undefined, // benchmark đo thật, không lấy cache
    // escalate cheap → strong only when the draft breaks a hard rule (technical accuracy first)
    quality: (raw) => { const d = finish(raw); return runQaRules({ title: d.title, body: d.body_markdown, meta: { meta_title: d.meta_title, meta_description: d.meta_description, cta: b.cta.text, sku: b.product_sku, ...expertMeta(d.body_markdown, d.references, raw.calcs) },
      claim_ids: d.claim_ids.filter((id) => usable.some((x) => x.id === id)), claims: usable, knownUrls: [...(ctx.inv.urls ?? []), ...allowedLinks], allowedHosts: ctx.inv.hosts ?? ["kavix.vn"], otherBodies: [] })
      // what A04's free auto-fix can repair by itself is not worth a 20× dearer model
      .findings.filter((f) => f.severity === "fail" && !AUTO_FIXABLE.has(f.rule)).map((f) => f.message); },
    mock: () => ({ ...skeletonDraft(b, usable), body_markdown: skeletonDraft(b, usable).body_markdown.replace("Bản khung do hệ thống lập (chế độ không dùng AI). Marketing cần viết thêm nội dung chi tiết trước khi gửi duyệt.", "[MOCK] Nội dung mô phỏng để kiểm thử luồng — không dùng để đăng.") + "\n\nNội dung mô phỏng này dùng để kiểm thử luồng phê duyệt và QA của hệ thống, mô tả các bước lựa chọn sản phẩm phù hợp cho công trình và cách liên hệ để nhận hồ sơ kỹ thuật." }),
  });
  const warnings: string[] = [];
  const d = gen.mode === "unavailable" ? { ...skeletonDraft(b, usable), references: [] } : finish(gen.output);
  const xMeta = gen.mode === "unavailable" || gen.mode === "mock" ? {} : expertMeta(d.body_markdown, d.references, gen.output.calcs);
  if (gen.mode === "unavailable") warnings.push(`Không dùng AI (${gen.reason}) — tạo bản khung, cần Marketing viết tiếp`);
  if (gen.mode !== "unavailable" && gen.escalated) warnings.push(`Đã nâng lên model ${gen.tier} vì bản của model rẻ không đạt luật QA`);
  if (gen.mode !== "unavailable" && gen.qualityProblems.length) warnings.push(...gen.qualityProblems.map((p) => "Còn lỗi sau AI: " + p));
  const allowedIds = new Set(usable.map((x) => x.id));
  const claimIds = d.claim_ids.filter((id) => allowedIds.has(id));
  if (gen.mode !== "unavailable") {
    // A04 tự kiểm bằng rule trước khi nộp (0 token): sửa những gì rule sửa được (từ ngữ nội bộ, link lạ, từ tuyệt đối…) và
    // V2.2: bỏ câu nêu tiêu chuẩn không có claim/nguồn nghiên cứu (R1, có đoạn trích) — trước đây là nguyên nhân trượt QA lần đầu số 1.
    const f = runQaRules({ title: d.title, body: d.body_markdown, meta: { meta_title: d.meta_title, meta_description: d.meta_description, cta: b.cta.text, sku: b.product_sku, ...xMeta }, claim_ids: claimIds, claims: usable,
      knownUrls: [...(ctx.inv.urls ?? []), ...allowedLinks], allowedHosts: ctx.inv.hosts ?? ["kavix.vn"], otherBodies: [] }).findings
      .filter((x) => AUTO_FIXABLE.has(x.rule) || (x.rule === "R1_STANDARD_NO_CLAIM" && !!x.excerpt));
    if (f.length) d.body_markdown = autoFix(d.body_markdown, f, b.cta);
  }
  if (claimIds.length !== d.claim_ids.length) warnings.push("Đã loại claim_id không nằm trong danh sách claim đã duyệt");

  const res = await h.db(async (c) => {
    let item = await contentItemForRun(c, h);
    if (!item) item = await createContentItem(c, h.orgId, { channel: "website", keyword: b.keyword, target_url: b.target_url, title: d.title, task_id: h.task.id, campaign_id: h.task.campaign_id, created_by: h.actor, content_type: benchmark ? "benchmark" : internal ? "internal_news" : "seo_article" });
    const v = await addVersion(c, h.orgId, item.id, {
      title: d.title, body: d.body_markdown,
      meta: { meta_title: d.meta_title, meta_description: d.meta_description, slug: d.slug, cta: b.cta.text, sku: b.product_sku, generated_by: gen.mode === "unavailable" ? "rules" : gen.mode, ...xMeta },
      claim_ids: claimIds,
    }, h.actor);
    return { item, v };
  });
  return out({
    status: "succeeded",
    summary: `Bản nháp v${res.v.version} "${d.title}" (${gen.mode === "unavailable" ? "bản khung" : gen.mode === "mock" ? "MOCK" : "AI"}), ${claimIds.length} claim.`,
    artifacts: [{ kind: "content_version", title: d.title, ref: res.v.id }],
    claim_ids: claimIds, warnings,
  });
};

const AUTO_FIXABLE = new Set(["R3_ABSOLUTE", "R5_URL_UNVERIFIED", "R6_CTA_MISSING", "R10_PLACEHOLDER", "R12_INTERNAL"]);

/** Deterministic auto-fix used when no model is configured (and as a safety pass after AI revision). */
export function autoFix(body: string, findings: Finding[], cta: { text: string; url: string | null }): string {
  let s = body;
  const kill = new Set<string>();
  for (const f of findings) {
    if (f.rule === "R3_ABSOLUTE" && f.excerpt) s = s.split(f.excerpt).join("").replace(/ {2,}/g, " ");
    if (f.rule === "R12_INTERNAL" && f.excerpt) {
      const x = f.excerpt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      s = s.replace(new RegExp(`\\s*\\([^()\\n]*${x}[^()\\n]*\\)`, "gi"), "").split("\n").filter((l) => !(l.trim().startsWith(">") && l.toLowerCase().includes(f.excerpt!.toLowerCase()))).join("\n");
      kill.add(f.excerpt);
    }
    if ((f.rule === "R1_STANDARD_NO_CLAIM" || f.rule === "R4_COMMITMENT" || f.rule === "R9_COMPETITOR_COMPARE") && f.excerpt) kill.add(f.excerpt);
    if (f.rule === "R4_COMMITMENT") for (const m of f.message.split(": ").slice(1).join(": ").split("; ")) kill.add(m);
    if (f.rule === "R5_URL_UNVERIFIED" && f.excerpt) {
      const u = f.excerpt;
      s = s.replace(new RegExp(`\\[([^\\]]+)\\]\\(${u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)`, "g"), "$1").split(u).join("");
    }
    if (f.rule === "R10_PLACEHOLDER") s = s.replace(/lorem ipsum|\[điền[^\]]*\]|\bTODO\b|\bTBD\b|xxx+/gi, "");
  }
  if (kill.size) {
    const hit = (t: string) => [...kill].some((k) => t.toLowerCase().includes(k.toLowerCase()));
    // Dòng bảng markdown giữ/xóa NGUYÊN DÒNG: cắt theo câu bên trong ô làm vỡ bảng (lỗi thật benchmark 08/12: hàng thiếu ô, bảng chỉ còn tiêu đề).
    s = s.split("\n").map((line) => (/^\s*\|/.test(line) ? (hit(line) ? null : line) : line.split(/(?<=[.!?])\s+/).filter((sent) => !hit(sent)).join(" ")))
      .filter((l): l is string => l !== null).join("\n");
  }
  s = dropEmptyTables(s);
  if (findings.some((f) => f.rule === "R6_CTA_MISSING")) s += `\n\n**${cta.text}**${cta.url ? `: [${cta.text}](${cta.url})` : ""}`;
  return s.replace(/\n{3,}/g, "\n\n").trim();
}

/** Bảng chỉ còn dòng tiêu đề (và dòng kẻ), không có dòng dữ liệu → bỏ cả bảng; không để bảng rỗng lên bài đăng. */
export function dropEmptyTables(md: string): string {
  const L = md.split("\n");
  const isRow = (x: string | undefined) => x !== undefined && /^\s*\|.*\|\s*$/.test(x);
  const isSep = (x: string | undefined) => x !== undefined && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(x);
  const out: string[] = [];
  for (let i = 0; i < L.length; i++) {
    if (isRow(L[i]) && !isSep(L[i]) && isSep(L[i + 1]) && !(isRow(L[i + 2]) && !isSep(L[i + 2]))) { i++; continue; }
    if (isSep(L[i]) && !isRow(L[i - 1])) continue;
    out.push(L[i]);
  }
  return out.join("\n");
}

/** Áp danh sách sửa theo đoạn. Mọi đoạn find phải có đúng trong bài; thiếu một đoạn → không áp gì (để viết lại cả bài). */
export function applyEdits(body: string, edits: { find: string; replace: string }[]): { ok: boolean; text: string } {
  if (!edits.length) return { ok: false, text: body };
  let t = body;
  for (const e of edits) {
    const i = t.indexOf(e.find);
    if (i < 0) return { ok: false, text: body };
    t = t.slice(0, i) + e.replace + t.slice(i + e.find.length);
  }
  return { ok: true, text: t.replace(/ {2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim() };
}

/** A04 — revise after QA findings (W03 loop, max 2 rounds). */
export const a04Revise: Handler = async (h) => {
  const findings = (h.task.input_json.qa_findings ?? []) as Finding[];
  const prep = await h.db(async (c) => ({ item: await contentItemForRun(c, h), brief: await runArtifact<ContentBrief>(c, h, "content_brief") }));
  if (!prep.item) return out({ status: "blocked", summary: "Không tìm thấy bản nháp để sửa" });
  const v = await h.db((c) => latestVersion(c, prep.item.id));
  const cta = prep.brief?.body.cta ?? { text: "Nhận báo giá KAVIX", url: null };
  // Cheapest path first: deterministic auto-fix; call the model only if hard rules still fail afterwards.
  const fixed = autoFix(v.body, findings, cta);
  const { claims, urls, conflicts } = await h.db(async (c) => ({ claims: await loadClaims(c), urls: (await inventory(c)).urls, conflicts: await openConflicts(c) }));
  // 14/12/2026: R9 (Catalogue ↔ MES) chỉ có trong runContentQa, trước đây A04 không thấy → "auto-fix đủ", tạo bản giống hệt, QA trượt lại đúng lỗi đó.
  const ruleFails = [
    ...runQaRules({ title: v.title, body: fixed, meta: { ...(v.meta ?? {}) }, claim_ids: v.claim_ids, claims, knownUrls: urls, allowedHosts: ["kavix.vn"], otherBodies: [] }).findings,
    ...conflictFindings(`${v.title}\n${fixed}`, conflicts),
  ].filter((f) => f.severity === "fail" && f.rule !== "R5_URL_UNVERIFIED");
  // Findings the rule engine cannot see (AI reviewer, the approver's note) need the model: auto-fix would return the same text,
  // and the same text gets the same verdict until the article is blocked.
  const remaining = [...ruleFails, ...findings.filter((f) => f.severity === "fail" && (f.rule === "AI_REVIEW" || f.rule === "CEO_NOTE"))];
  const usableNow = claims.filter((x) => isClaimUsable(x, v.meta?.sku));
  const mine = v.meta?.standard === EXPERT_STANDARD ? usableNow : usableNow.filter((x) => v.claim_ids.includes(x.id));
  // KMC 2.0 (tối ưu token): lỗi nào cũng chỉ ra đúng đoạn (excerpt có trong bài) và không phải ý kiến CEO → model chỉ trả các
  // đoạn thay thế (vài trăm token ra) thay vì viết lại toàn bài (~5.000 token ra). Đoạn thay không khớp → mới viết lại cả bài.
  const local = remaining.length > 0 && remaining.length <= 8 && remaining.every((f) => f.rule !== "CEO_NOTE" && !!f.excerpt && fixed.includes(f.excerpt));
  if (local) {
    const ed = await h.llm({
      staticContext: `CLAIM ĐÃ DUYỆT (chỉ được nêu kết quả thử nghiệm/tiêu chuẩn theo các câu này):\n${mine.map((x) => `- ${publicClaim(x.statement)}`).join("\n") || "(không có)"}`,
      instructions: `Sửa đúng các đoạn bị nêu trong findings. Với mỗi finding trả 1 edit: find = nguyên văn một đoạn ngắn trong bài chứa excerpt (chép đúng từng ký tự, tối đa 300 ký tự), replace = đoạn đã sửa (có thể rỗng để xóa). Không đổi phần khác của bài, không thêm thông số mới.\n${PUBLIC_WRITING}`,
      data: { findings: remaining.map((f) => ({ rule: f.rule, message: f.message, excerpt: f.excerpt })), body: fixed },
      schema: z.object({ edits: z.array(z.object({ find: z.string().min(3).max(400), replace: z.string().max(1200) })).max(12) }), toolName: "content_edits",
      mock: () => ({ edits: [] as { find: string; replace: string }[] }),
    });
    if (ed.mode !== "unavailable") {
      const r = applyEdits(fixed, ed.output.edits);
      const body2 = r.ok ? autoFix(r.text, findings.filter((f) => f.rule !== "R6_CTA_MISSING"), cta) : v.body;
      if (r.ok && body2 !== v.body) {
        const nv = await h.db((c) => addVersion(c, h.orgId, prep.item!.id, { title: v.title, body: body2, meta: { ...v.meta, revised_round: h.task.qa_rounds, revision_mode: "edits" }, claim_ids: v.claim_ids }, h.actor));
        return out({ status: "succeeded", summary: `Đã sửa ${ed.output.edits.length} đoạn thành v${nv.version} (vòng ${h.task.qa_rounds}, sửa theo đoạn)`, artifacts: [{ kind: "content_version", title: v.title, ref: nv.id }] });
      }
    }
  }
  const isExpert = v.meta?.standard === EXPERT_STANDARD;
  // Numbers [n] in this version follow meta.references; sources A04 has not used yet continue after them.
  const used = (v.meta?.references ?? []) as { n: number; title: string; url: string | null }[];
  const pack = isExpert ? (await h.db((c) => runArtifact<ResearchPack>(c, h, "article_research")))?.body ?? null : null;
  const spare = (pack?.sources ?? []).filter((s) => !used.some((u) => u.url === s.url)).map((s, k) => ({ ...s, was: s.n, n: used.length + k + 1 }));
  const numOf = new Map([...(pack?.sources ?? []).map((s) => [s.n, used.find((u) => u.url === s.url)?.n ?? spare.find((x) => x.was === s.n)!.n] as const)]);
  const sources = [...used, ...spare.map(({ n, title, url }) => ({ n, title, url }))];
  const gen = !remaining.length ? ({ mode: "unavailable", reason: "auto-fix đủ", inputHash: "" } as const) : await h.llm({
    ...(isExpert ? { batch: true, deep: true, maxTokens: 26_000, timeoutMs: 150_000 } : {}),
    staticContext: `CLAIM ĐÃ DUYỆT (chỉ được nêu kết quả thử nghiệm/tiêu chuẩn theo các câu này):\n${mine.map((x) => `- ${publicClaim(x.statement)}`).join("\n") || "(không có)"}`,
    instructions: `Sửa bài theo findings. CEO_NOTE là ý kiến của người duyệt: phải làm theo. AI_REVIEW: sửa đúng câu bị nêu. Giữ các phần không có lỗi, xóa câu chứa tiêu chuẩn/chứng nhận không có claim, bỏ từ tuyệt đối, chỉ giữ link đang có trong bài, giữ CTA. Trả lại title và TOÀN BỘ bài đã sửa.\n${PUBLIC_WRITING}${isExpert ? `\n${EXPERT_WRITING}\nKhi bổ sung chiều sâu, dùng research; số [n] đang có trong bài giữ nguyên ý nghĩa theo research.sources.` : ""}`,
    data: { findings: remaining.map((f) => ({ rule: f.rule, message: f.message, excerpt: f.excerpt })), title: v.title, body: isExpert ? stripReferences(fixed) : fixed,
      ...(pack ? { research: { ...pack, sources, facts: pack.facts.map((x) => ({ ...x, source: numOf.get(x.source) })), acceptance: pack.acceptance.map((x) => ({ ...x, source: x.source ? numOf.get(x.source) : undefined })) } } : {}) },
    schema: z.object({ title: z.string().optional(), body_markdown: z.string().min(300), calcs: CalcList.optional() }), toolName: "content_revision",
    mock: (): { title?: string; body_markdown: string; calcs?: z.infer<typeof CalcList> } => ({ body_markdown: autoFix(v.body, findings, cta) }),
  });
  const rewritten = gen.mode === "unavailable" ? fixed : autoFix(gen.output.body_markdown.trim().replace(/^#\s+[^\n]+\n+/, ""), findings.filter((f) => f.rule !== "R6_CTA_MISSING"), cta);
  const refd = isExpert && gen.mode !== "unavailable" ? applyReferences(rewritten, sources) : null;
  const body = refd ? refd.body : rewritten;
  const title = gen.mode !== "unavailable" && gen.output.title && gen.output.title.trim().length >= 10 ? cutAt(gen.output.title.trim(), 120) : v.title;
  // 14/12/2026: bản "đã sửa" giống hệt bản cũ → QA chắc chắn trượt lại y như cũ. Không tạo phiên bản, không tính vòng: dừng và nói rõ cần người.
  if (body === v.body && title === v.title) {
    // Vòng "chỉnh theo góp ý" của bài ĐÃ ĐẠT QA: không chỉnh được thì giữ nguyên bản đã đạt, chuỗi việc đi tiếp.
    if ((h.task.input_json as { polish?: boolean }).polish) return out({ status: "succeeded", summary: `Góp ý không cần đổi nội dung — giữ nguyên v${v.version} (đã đạt QA)` });
    const left = [...remaining, ...findings.filter((f) => f.severity === "fail" && !remaining.some((x) => x.rule === f.rule && x.message === f.message))];
    await h.db((c) => c.query("update kmc.content_items set status = 'blocked' where id = $1 and status in ('draft','qa_pass','qa_fail')", [prep.item!.id]));
    return out({ status: "blocked", summary: `A04 không sửa được bài (bản sửa giống hệt v${v.version}${gen.mode === "unavailable" ? `; ${gen.reason}` : ""}) — cần người sửa tay rồi chạy QA lại.`,
      warnings: left.map((f) => f.message).slice(0, 8),
      // Có việc cụ thể cho người → A01 giao người (không xếp chạy lại cùng một bản như trước).
      proposed_actions: [
        ...left.slice(0, 5).map((f) => ({ type: "update_brief", owner_role: "marketing", due_in_hours: 24, description: `Sửa: ${f.message}${f.excerpt ? ` (đoạn: "${String(f.excerpt).slice(0, 80)}")` : ""}` })),
        { type: "flag_for_review", owner_role: "marketing", due_in_hours: 24, description: `Mở bài để sửa: ${appUrl()}/content/${prep.item.id}` },
      ] });
  }
  const nv = await h.db((c) => addVersion(c, h.orgId, prep.item.id, { title, body, meta: { ...v.meta, ...(title !== v.title ? { meta_title: cutAt(title, 65) } : {}), ...(refd ? { references: refd.references, calc_errors: calcErrors(gen.mode !== "unavailable" ? gen.output.calcs : undefined) } : {}), revised_round: h.task.qa_rounds, revision_mode: "full" }, claim_ids: [...new Set([...v.claim_ids, ...(gen.mode === "unavailable" ? [] : claimsMentioned(body, usableNow))])] }, h.actor));
  return out({ status: "succeeded", summary: `Đã sửa thành v${nv.version} (vòng ${h.task.qa_rounds}) — ${findings.filter((f) => f.severity === "fail").length} lỗi cần xử lý`, artifacts: [{ kind: "content_version", title: v.title, ref: nv.id }] });
};

const AiReview = z.object({ expert_score: z.number().optional(), expert_gaps: z.array(z.string()).optional(), findings: z.array(z.object({ message: z.string(), severity: z.string(), excerpt: z.string().nullish() })) });
/** QA delta: các đoạn mới/đổi so với bản trước + lỗi "fail" của AI vòng trước. Đổi > 50% bài (viết lại toàn bộ) → null = chấm lại cả bài. */
export function qaDelta(prevBody: string, body: string, prevFindings: Finding[]): { changed: string[]; previous_fails: { message: string; excerpt?: string }[] } | null {
  const paras = (t: string) => t.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
  const old = new Set(paras(prevBody));
  const cur = paras(body);
  const changed = cur.filter((p) => !old.has(p));
  const curLen = cur.reduce((n, p) => n + p.length, 0) || 1;
  if (changed.reduce((n, p) => n + p.length, 0) / curLen > 0.5) return null;
  const previous_fails = (prevFindings ?? []).filter((f) => f.rule === "AI_REVIEW" && f.severity === "fail").map((f) => ({ message: f.message, excerpt: f.excerpt }));
  return { changed: changed.slice(0, 12), previous_fails };
}

/** Gắn utm_source/medium/campaign vào link nội bộ (giữ nguyên nếu không có chiến dịch hoặc link đã có tham số). */
/** Gắn mã bài vào link CTA (utm_content) để lead từ form tính được về đúng bài (học từ số liệu, CEO 14/12/2026). */
export function withArticleTag(url: string | null, keyword: string): string | null {
  if (!url || /[?&]utm_content=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}utm_content=${articleTag(keyword)}`;
}

export function withUtm(url: string | null, campaign: string | undefined): string | null {
  if (!url || !campaign || url.includes("?")) return url;
  return `${url}?utm_source=kavix.vn&utm_medium=seo_article&utm_campaign=${encodeURIComponent(campaign)}`;
}

/** Đoạn bị AI nêu chỉ chứa số có trong claim đã duyệt của bài (và có ít nhất 1 số) → đó là nội dung claim, không phải thông số lạ. */
export function matchesApprovedClaim(excerpt: string, claimText: string): boolean {
  // Bỏ số nằm trong mã sản phẩm (F120-KV15S2LZ): "120" của mã không phải "120 phút".
  const nums = (t: string) => (t.match(/(?<![\p{L}\d.,-])\d+(?:[.,]\d+)?(?![\p{L}\d])/gu) ?? []).map((x) => Number(x.replace(",", ".")));
  const ex = nums(excerpt), cl = new Set(nums(claimText));
  return ex.length > 0 && ex.every((n) => cl.has(n));
}

/** Is the reviewer's quote (possibly shortened with …) in the article? */
export function quotedInText(excerpt: string, body: string): boolean {
  const n = (t: string) => t.toLowerCase().replace(/[*_`"“”]/g, "").replace(/\s+/g, " ").trim();
  const b = n(body);
  const parts = excerpt.split(/…|\.\.\./).map(n).filter((x) => x.length >= 8);
  return parts.length ? parts.some((x) => b.includes(x)) : b.includes(n(excerpt));
}

/** Tolerant severity: anything that clearly means "must fix" is a fail, the rest is a warning. */
const sev = (s: string): "fail" | "warn" => (/^(fail|error|critical|high|blocker|lỗi|nghiêm trọng)/i.test(s.trim()) ? "fail" : "warn");

/** A10 — QA of the latest draft. Rule FAIL cannot be overridden by AI. Fail → back to A04 (≤2 rounds) → blocked. */
export const a10ContentQa: Handler = async (h) => {
  const prep = await h.db(async (c) => {
    const item = await contentItemForRun(c, h);
    return { item, v: item ? await latestVersion(c, item.id) : null, claims: await loadClaims(c) };
  });
  if (!prep.item || !prep.v) return out({ status: "blocked", summary: "Không có bản nháp để QA" });
  // Rules first (free). The AI reviewer runs only when the rules already pass — never pay to review a draft that fails anyway.
  let qa = await h.db((c) => runContentQa(c, h.orgId, prep.v.id, h.actor));
  let mode = "rules";
  const features = await h.db((c) => aiFeatures(c));
  // Sau vòng "chỉnh theo góp ý" của một bài ĐÃ ĐẠT: chỉ kiểm tra lại bằng rule (AI đã duyệt nội dung). Rule trượt → khôi phục bản đã đạt.
  // Tránh vòng lặp không hội tụ (AI chấm lại từ đầu, mỗi lần một ý) và tiết kiệm 1 lần gọi AI.
  const afterPolish = (h.task.input_json as { after_polish_of?: string } | null)?.after_polish_of ?? null;
  // The QA row must say the AI reviewer accepted the text, otherwise liveGate (which wants rules+ai) only makes a WordPress draft.
  const baseMode = afterPolish ? (await h.db(async (c) => (await c.query("select mode from kmc.qa_checks where artifact_ref = $1 and verdict = 'pass' order by reviewed_at desc limit 1", [afterPolish])).rows[0]?.mode)) as "rules" | "rules+ai" | "rules+mock" | undefined : undefined;
  const onlyEdits = prep.v.meta?.revision_mode === "edits"; // the reviewer's own spot edits; a full rewrite is reviewed again below
  if (afterPolish && !(qa.verdict === "pass" && !onlyEdits)) {
    if (qa.verdict === "pass" && baseMode) await h.db((c) => runContentQa(c, h.orgId, prep.v!.id, h.actor, [], baseMode));
    if (qa.verdict === "pass") return out({ status: "succeeded", summary: `QA PASS v${prep.v.version} (rules, sau khi chỉnh theo góp ý)` });
    const nv = await h.db(async (c) => {
      const old = (await c.query("select title, body, meta, claim_ids from kmc.content_versions where id = $1", [afterPolish])).rows[0];
      const back = await addVersion(c, h.orgId, prep.item!.id, { title: old.title, body: old.body, meta: { ...old.meta, restored_from: afterPolish }, claim_ids: old.claim_ids }, h.actor);
      if (baseMode) await runContentQa(c, h.orgId, back.id, h.actor, [], baseMode);
      return back;
    });
    return out({ status: "succeeded", summary: `Bản chỉnh theo góp ý trượt rule → giữ bản đã đạt QA (v${nv.version})`, warnings: (qa.findings as Finding[]).map((f) => f.message) });
  }
  if (qa.verdict === "pass" && features.qa_ai_review) {
    const ref = await h.db(async (c) => {
      const inv = await inventory(c);
      // Vòng QA lại sau khi A04 sửa: chỉ chấm phần đã đổi + lỗi vòng trước (delta) → ít token, và không "bới" lỗi mới ở đoạn đã duyệt.
      const prev = h.task.qa_rounds > 0
        ? (await c.query(
            `select v.body, q.findings from kmc.content_versions v join kmc.qa_checks q on q.artifact_ref = v.id
              where v.content_item_id = $1 and v.version < $2 and q.mode in ('rules+ai','rules+mock') order by v.version desc, q.reviewed_at desc limit 1`,
            [prep.item!.id, prep.v!.version])).rows[0] as { body: string; findings: Finding[] } | undefined
        : undefined;
      return { prev, verified_urls: extractUrls(prep.v.body).filter((u) => inv.urls.includes(u) || inv.urls.includes(u + "/")), docs: await retrieveKnowledge(c, prep.item.keyword ?? prep.v.title, prep.v.meta?.sku ?? null, 3, 1500, "qa") };
    });
    const isExpert = prep.v.meta?.standard === EXPERT_STANDARD;
    const research = isExpert ? (await h.db((c) => runArtifact<ResearchPack>(c, h, "article_research")))?.body ?? null : null;
    // CEO 14/12/2026: bài phải bám đúng dòng sản phẩm + nhóm người đọc của brief.
    const focus = (await h.db((c) => runArtifact<ContentBrief>(c, h, "content_brief")))?.body ?? null;
    const focusRule = focus?.pillar_label ? ` (6) nội dung chính lệch khỏi dòng sản phẩm "${focus.pillar_label}" hoặc nhóm người đọc "${focus.reader_label}" của bài (ví dụ bài F120 cho nhà thầu PCCC mà phần lớn nói về dây dân dụng cho chủ nhà).` : "";
    const delta = ref.prev ? qaDelta(ref.prev.body, prep.v.body, ref.prev.findings) : null;
    const claimsData = prep.claims.filter((x) => prep.v.claim_ids.includes(x.id)).map((x) => ({ id: x.id, statement: x.statement }));
    const ai = delta ? await h.llm<z.infer<typeof AiReview>>({
      instructions: `Rà soát LẠI bài sau khi tác giả sửa. CHỈ xét: (a) previous_fails đã được sửa chưa (còn → nêu lại, severity "fail"); (b) changed_paragraphs có lỗi mới không. Không xét phần khác của bài (đã duyệt vòng trước).
Claims là đúng (đã đối chiếu phiếu gốc). approved_documents: thông số có trong đó được phép dùng. Kiến thức ngành phổ thông không cần nguồn.
severity "fail" CHỈ khi: trái claim/tài liệu; thông số/kết quả thử/chứng nhận KAVIX không có trong claims/approved_documents; suy rộng kết quả thử sang mã khác; sai kỹ thuật điện rõ ràng; câu chữ nội bộ lọt vào bài. Còn lại "warn".
Tối đa 4 vấn đề; message ≤40 từ, excerpt ≤20 từ (chép đúng từ changed_paragraphs). Không có thì findings rỗng.`,
      data: { previous_fails: delta.previous_fails, changed_paragraphs: delta.changed, approved_documents: ref.docs.map((k) => ({ title: k.title, text: k.text.slice(0, 900) })), claims: claimsData },
      schema: AiReview, toolName: "qa_review", mock: () => ({ findings: [] }),
    }) : await h.llm<z.infer<typeof AiReview>>({
      ...(isExpert ? { tier: "strong" as const, deep: true, maxTokens: 10_000, timeoutMs: 150_000 } : {}), // checking an expert article needs at least the author's level
      instructions: `Rà soát bài sẽ đăng công khai trên kavix.vn. Chỉ liệt kê vấn đề, không viết lại bài, không liệt kê điểm đã đạt.
Đã được kiểm tra, KHÔNG nêu lại: claims (Kỹ thuật/CEO đã đối chiếu phiếu gốc — coi là đúng, kể cả ngày, số phiếu); verified_urls (link có thật); có CTA; claim_id (không hiện trong bài).
approved_documents là tài liệu KAVIX đã duyệt: thông số có trong đó được phép dùng.
severity "fail" CHỈ khi: (1) câu trái với claim hoặc tài liệu; (2) nêu thông số, kết quả thử nghiệm, chứng nhận của KAVIX không có trong claims/approved_documents; (3) suy rộng kết quả thử nghiệm sang mã/dòng khác; (4) sai kiến thức kỹ thuật điện rõ ràng; (5) câu chữ nội bộ lọt vào bài (claim, SKU đã duyệt, suy luận, thiếu dữ liệu, cần xác minh);${focusRule} Kiến thức ngành phổ thông không cần nguồn. Mọi góp ý khác là "warn".
Tối đa 6 vấn đề quan trọng nhất; mỗi message tối đa 40 từ, excerpt tối đa 20 từ. Không có vấn đề thì trả findings rỗng.${isExpert ? `\n${EXPERT_REVIEW}\nresearch.sources không cùng số với [n] trong bài; đối chiếu theo nội dung, không theo số. Tài liệu tham khảo cuối bài do hệ thống dựng: không nêu lỗi về nó.` : ""}`,
      data: { title: prep.v.title, body: isExpert ? stripReferences(prep.v.body) : prep.v.body, ...(research ? { research: { facts: research.facts.map((x) => x.statement), standards: research.standards } } : {}), verified_urls: ref.verified_urls, approved_documents: ref.docs.map((k) => ({ title: k.title, text: k.text })), claims: claimsData },
      schema: AiReview, toolName: "qa_review", mock: () => ({ findings: [] }),
    });
    if (ai.mode !== "unavailable") {
      mode = ai.mode === "mock" ? "rules+mock" : "rules+ai";
      const claimText = prep.claims.filter((x) => prep.v!.claim_ids.includes(x.id)).map((x) => x.statement).join("\n");
      const extra: Finding[] = ai.output.findings.slice(0, 10).map((f) => {
        const severity = sev(f.severity);
        // Quy định: claim đã duyệt là đúng. AI kiểm tra (model rẻ) đôi khi đánh trượt chính câu chép từ claim → hạ thành góp ý.
        if (severity === "fail" && f.excerpt && claimText && matchesApprovedClaim(f.excerpt, claimText))
          return { rule: "AI_REVIEW", severity: "warn" as const, message: `${f.message} (đã khớp claim đã duyệt — không chặn)`, excerpt: f.excerpt };
        // Re-review: the cheap model sometimes repeats a fault that is already gone. The quoted words must really be in the text.
        if (severity === "fail" && delta && f.excerpt && !quotedInText(f.excerpt, prep.v!.body))
          return { rule: "AI_REVIEW", severity: "warn" as const, message: `${f.message} (đoạn trích không còn trong bài — không chặn)`, excerpt: f.excerpt };
        return { rule: "AI_REVIEW", severity, message: f.message, excerpt: f.excerpt ?? undefined };
      });
      if (isExpert && !delta && ai.mode !== "mock" && typeof ai.output.expert_score === "number" && ai.output.expert_score < EXPERT_PASS_SCORE) {
        extra.push({ rule: "AI_REVIEW", severity: "fail", message: `Chưa đạt trình độ chuyên gia (${Math.round(ai.output.expert_score)}/100, cần ${EXPERT_PASS_SCORE}). Bổ sung: ${(ai.output.expert_gaps ?? []).slice(0, 4).join("; ") || "cơ chế, số liệu có nguồn, ví dụ tính, giá trị nghiệm thu"}` });
      }
      qa = await h.db((c) => runContentQa(c, h.orgId, prep.v.id, h.actor, extra, mode as "rules+ai" | "rules+mock"));
    }
  }
  const fails = (qa.findings as Finding[]).filter((f) => f.severity === "fail");
  const advice = (qa.findings as Finding[]).filter((f) => f.rule === "AI_REVIEW" && f.severity === "warn");
  // Going live without a person in between: A04 first takes the reviewer's suggestions into account (once).
  // Chỉ chỉnh theo góp ý khi sửa tại chỗ được (mọi góp ý có đoạn trích nằm trong bài) — góp ý không bắt buộc không đáng một lần viết lại cả bài.
  const localAdvice = advice.length > 0 && advice.length <= 8 && advice.every((f) => !!f.excerpt && prep.v!.body.includes(f.excerpt));
  const polish = qa.verdict === "pass" && localAdvice && h.task.qa_rounds === 0 && (await h.db(liveEnabled));
  if (qa.verdict === "pass" && !polish) return out({ status: "succeeded", summary: `QA PASS v${prep.v.version} (${mode})`, warnings: (qa.findings as Finding[]).map((f) => f.message) });

  if (h.task.qa_rounds < 2) {
    const round = h.task.qa_rounds + 1;
    await h.db(async (c) => {
      const rev = await c.query(
        `insert into kmc.tasks (org_id, root_id, parent_id, workflow_id, step_key, agent_id, title, objective, input_json, created_by, due_at, max_cost_vnd, idempotency_key, qa_rounds, campaign_id)
         values ($1,$2,$3,$4,'revise','A04',$5,'Sửa bài theo lỗi QA',$6,$7, now() + interval '6 hours', 30000, $8, $9, $10) returning id`,
        [h.orgId, h.task.root_id, h.task.id, h.task.workflow_id, `Sửa bài theo QA (vòng ${round})`, JSON.stringify({ qa_findings: polish ? advice.map((f) => ({ ...f, severity: "fail" })) : qa.findings, ...(polish ? { polish: true } : {}) }), h.actor, `${h.task.idempotency_key}:rev${round}`, round, h.task.campaign_id],
      );
      const nq = await c.query(
        `insert into kmc.tasks (org_id, root_id, parent_id, workflow_id, step_key, agent_id, title, objective, input_json, created_by, due_at, max_cost_vnd, idempotency_key, qa_rounds, campaign_id)
         values ($1,$2,$3,$4,'qa','A10',$5,'QA lại sau khi sửa',$10,$6, now() + interval '7 hours', 10000, $7, $8, $9) returning id`,
        [h.orgId, h.task.root_id, h.task.id, h.task.workflow_id, `QA lại (vòng ${round})`, h.actor, `${h.task.idempotency_key}:qa${round}`, round, h.task.campaign_id,
          JSON.stringify(polish ? { after_polish_of: prep.v.id } : {})],
      );
      await c.query("insert into kmc.task_dependencies (org_id, task_id, depends_on_id) values ($1,$2,$3)", [h.orgId, nq.rows[0].id, rev.rows[0].id]);
      // downstream steps now wait for the new QA task
      const deps = (await c.query("select task_id from kmc.task_dependencies where depends_on_id = $1", [h.task.id])).rows;
      for (const d of deps) {
        await c.query("delete from kmc.task_dependencies where task_id = $1 and depends_on_id = $2", [d.task_id, h.task.id]);
        await c.query("insert into kmc.task_dependencies (org_id, task_id, depends_on_id) values ($1,$2,$3)", [h.orgId, d.task_id, nq.rows[0].id]);
      }
    });
    if (polish) return out({ status: "succeeded", summary: `QA PASS v${prep.v.version}, còn ${advice.length} góp ý → A04 chỉnh một lượt trước khi đăng`, warnings: advice.map((f) => f.message) });
    return out({ status: "succeeded", summary: `QA FAIL v${prep.v.version}: ${fails.length} lỗi → trả về A04 sửa (vòng ${round}/2)`, warnings: fails.map((f) => f.message) });
  }
  await h.db((c) => c.query("update kmc.content_items set status = 'blocked' where id = $1", [prep.item.id]));
  const base = appUrl();
  const needClaim = fails.some((f) => /^R[12]_/.test(f.rule));
  return out({ status: "blocked", summary: `QA FAIL sau 2 vòng tự sửa — còn ${fails.length} lỗi, cần người sửa tay rồi chạy QA lại.`, warnings: fails.map((f) => f.message),
    proposed_actions: [
      ...fails.slice(0, 5).map((f) => ({ type: "update_brief", owner_role: "marketing", due_in_hours: 24, description: `Sửa: ${f.message}${f.excerpt ? ` (đoạn: "${String(f.excerpt).slice(0, 80)}")` : ""}` })),
      { type: "flag_for_review", owner_role: "marketing", due_in_hours: 24, description: `Mở bài để sửa: ${base}/content/${prep.item.id}` },
      ...(needClaim ? [{ type: "request_approval", owner_role: "technical", due_in_hours: 48, description: `Lỗi liên quan claim/tiêu chuẩn: bỏ câu đó, hoặc Kỹ thuật duyệt claim phù hợp ở ${base}/knowledge` }] : []),
    ] });
};

/** A01 — W03 final step (CEO 06–07/12/2026: "A01 được quyền duyệt và đăng bài"). Rules: src/core/publish.ts. */
export const a01RequestApproval: Handler = async (h) =>
  h.db(async (c) => {
    const item = await contentItemForRun(c, h);
    const v = item ? await latestVersion(c, item.id) : null;
    if (!v) return out({ status: "blocked", summary: "Không có nội dung để đăng" });
    // Benchmark (KMC 2.0): chạy đủ quy trình viết + QA bằng model thật để đo token/chất lượng, KHÔNG đăng, không xin duyệt.
    if (item.content_type === "benchmark") return out({ status: "succeeded", summary: `Benchmark: "${v.title}" v${v.version} — không đăng (chỉ đo token và chất lượng).` });
    const gate = await liveGate(c, v);
    // A person rejected an earlier version of this article → the rewrite goes back to that person, A01 does not overrule.
    const rejectedBy = (await c.query(
      "select a.approver_id from kmc.approvals a where a.target_id = $1 and a.action_type = 'publish_website' and a.status = 'rejected' and a.approver_id is not null order by a.decided_at desc limit 1",
      [item.id])).rows[0] as { approver_id: string } | undefined;
    if (rejectedBy) {
      const ap = await requestPublish(c, h.orgId, item.id, v, gate.live);
      await c.query(`insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key) values ($1,$2,'ceo_decision',$3,$4,$5,$6) on conflict do nothing`,
        [h.orgId, rejectedBy.approver_id, `Bài đã sửa theo ý anh/chị, chờ duyệt lại: ${v.title}`.slice(0, 200), v.title, `/approvals/${ap.id}`, `approval:${ap.id}:${rejectedBy.approver_id}`]);
      return out({ status: "succeeded", summary: `"${v.title}" v${v.version} đã sửa theo ý kiến từ chối trước đó — chờ người đã từ chối duyệt lại.` });
    }
    await a01Publish(c, h.orgId, item.id, v, gate.live, { taskId: h.task.id, rootId: h.task.root_id });
    return out({ status: "succeeded", summary: gate.live ? `A01 đã duyệt "${v.title}" v${v.version} — đang đăng lên kavix.vn.` : `A01 đã duyệt "${v.title}" v${v.version} → bản nháp trên kavix.vn (${gate.reason}).`, warnings: gate.live ? [] : [gate.reason] });
  });
