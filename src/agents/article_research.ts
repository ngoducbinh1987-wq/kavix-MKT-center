import { z } from "zod";
import { out, saveArtifact, runArtifact, nonUrgent, type Handler } from "./ctx";
import type { ContentBrief } from "./content";
import { hostOf, normUrl, type ResearchPack } from "@/core/expert";
import { v3Config } from "@/v3/config";
import { remember, recall, markUsed } from "@/v3/memory";

/** W03:research (A02) — nghiên cứu tài liệu gốc trước khi A04 viết (CEO 07/12/2026: "bài viết phải có đầu tư nghiên cứu").
 *  Nguồn chỉ được giữ khi đường link nằm trong kết quả tìm kiếm thật của lượt gọi đó. */

const Out = z.object({
  sources: z.array(z.object({ n: z.number(), title: z.string(), url: z.string() })),
  facts: z.array(z.object({ statement: z.string(), source: z.number() })),
  standards: z.array(z.object({ code: z.string(), note: z.string().optional() })).optional(),
  formulas: z.array(z.object({ name: z.string(), formula: z.string(), use: z.string().optional() })).optional(),
  acceptance: z.array(z.object({ test: z.string(), pass: z.string(), if_not: z.string().optional(), source: z.number().optional() })).optional(),
  mistakes: z.array(z.string()).optional(),
  questions: z.array(z.string()).optional(),
  serp: z.object({ top: z.array(z.object({ title: z.string(), url: z.string() })).max(10), questions: z.array(z.string()).max(8), gaps: z.array(z.string()).max(8) }).optional()
    .describe("Lượt tìm cuối: các bài tiếng Việt đang đứng đầu Google cho đúng từ khóa"),
  search_results: z.array(z.object({ url: z.string(), title: z.string() })).optional().describe("Hệ thống tự điền, để trống"),
});

/** Đối thủ cáp trong nước, sàn bán hàng, mạng xã hội, trang chép lại: không dùng làm nguồn kỹ thuật. */
const BAD_HOST = /(cadivi|cadisun|lioa|goldcup|daphaco|tranphu|thinhphat|taya|ls-?vina|kavix|heizka|shopee|lazada|tiki|facebook|youtube|tiktok|pinterest|scribd|studocu|slideshare|quora|reddit|wikipedia|123doc|tailieu)/i;

export function cleanResearch(raw: z.infer<typeof Out>): ResearchPack {
  const real = new Map((raw.search_results ?? []).map((s) => [normUrl(s.url), s.url]));
  const sources = raw.sources.filter((s) => real.has(normUrl(s.url)) && !BAD_HOST.test(hostOf(s.url)))
    .filter((s, k, a) => a.findIndex((x) => normUrl(x.url) === normUrl(s.url)) === k).slice(0, 14)
    .map((s) => ({ n: s.n, title: s.title.trim().slice(0, 140), url: real.get(normUrl(s.url))! }));
  const ok = new Set(sources.map((s) => s.n));
  return {
    sources, facts: raw.facts.filter((f) => ok.has(f.source)).slice(0, 40), standards: (raw.standards ?? []).slice(0, 12), formulas: (raw.formulas ?? []).slice(0, 8),
    acceptance: (raw.acceptance ?? []).map((a) => (a.source && !ok.has(a.source) ? { ...a, source: undefined } : a)).slice(0, 12),
    mistakes: (raw.mistakes ?? []).slice(0, 8), questions: (raw.questions ?? []).slice(0, 8),
    // Bài đầu bảng: chỉ giữ link có thật trong kết quả tìm kiếm; câu hỏi / chỗ thiếu là gợi ý góc viết, không phải dữ kiện.
    ...(raw.serp ? { serp: { top: raw.serp.top.filter((t) => real.has(normUrl(t.url))).map((t) => ({ title: t.title.trim().slice(0, 140), url: real.get(normUrl(t.url))! })).slice(0, 8),
      questions: raw.serp.questions.map((q) => q.trim()).filter(Boolean).slice(0, 8), gaps: raw.serp.gaps.map((q) => q.trim()).filter(Boolean).slice(0, 8) } } : {}),
  };
}

export const MIN_SOURCES = 4;
/** V3: kết quả model rẻ đủ dùng khi có ≥ 5 nguồn kỹ thuật, ≥ 12 dữ kiện và ≥ 8 dữ kiện có con số. Thiếu → chạy lại bằng model mạnh. */
export const goodResearch = (p: ResearchPack) => p.sources.length >= 5 && p.facts.length >= 12 && p.facts.filter((f) => /\d/.test(f.statement)).length >= 8;

/** V3: ghép lại gói nghiên cứu từ bộ nhớ dùng chung (cùng chủ đề, còn hạn). null = chưa đủ, phải tìm mới. */
export function packFromMemory(rows: { fact: string; source_url: string; source_title?: string | null }[]): ResearchPack | null {
  const urls = [...new Map(rows.map((r) => [normUrl(r.source_url), r])).values()].slice(0, 14);
  const sources = urls.map((r, k) => ({ n: k + 1, title: r.source_title ?? hostOf(r.source_url), url: r.source_url }));
  const pack: ResearchPack = { sources, facts: rows.flatMap((r) => { const n = sources.find((s) => normUrl(s.url!) === normUrl(r.source_url))?.n; return n ? [{ statement: r.fact, source: n }] : []; }).slice(0, 40),
    standards: [], formulas: [], acceptance: [], mistakes: [], questions: [] };
  return goodResearch(pack) ? pack : null;
}

export const a02ArticleResearch: Handler = async (h) => {
  const prep = await h.db(async (c) => ({
    brief: await runArtifact<ContentBrief>(c, h, "content_brief"),
    newsType: (await c.query("select input_json->>'news_type' as t from kmc.tasks where root_id = $1 and step_key = 'brief' limit 1", [h.task.root_id])).rows[0]?.t as string | null,
  }));
  if (prep.newsType === "noi_bo") return out({ status: "succeeded", summary: "Tin nội bộ — không cần nghiên cứu tài liệu kỹ thuật." });
  if (!prep.brief) return out({ status: "blocked", summary: "Không có brief", missing_inputs: ["Content brief từ A03"] });
  const b = prep.brief.body;
  const business = b.audience === "dai_ly";
  const v3 = await h.db((c) => v3Config(c));
  if (v3.enabled && !b.ceo_note) {
    const mem = await h.db((c) => recall(c, b.keyword));
    const reused = packFromMemory(mem);
    if (reused) {
      const aid = await h.db(async (c) => { await markUsed(c, mem.map((m) => m.id)); return saveArtifact(c, h, "article_research", `Nghiên cứu (dùng lại): ${b.keyword}`, reused); });
      return out({ status: "succeeded", summary: `Dùng lại ${reused.facts.length} dữ kiện từ ${reused.sources.length} nguồn đã nghiên cứu cho "${b.keyword}" — không tốn lượt tìm mới.`, artifacts: [{ kind: "article_research", title: b.keyword, ref: aid }] });
    }
  }
  const ask = (tier: "cheap" | "strong") => h.llm<z.infer<typeof Out>>({
    webSearch: 6, tier, ...(tier === "cheap" ? { maxTokens: 7000 } : {}), batch: nonUrgent(h), timeoutMs: 150_000,
    instructions: `Bạn là kỹ sư trưởng ngành dây cáp, điện nhẹ (ELV), BMS, PCCC. Nghiên cứu tài liệu cho một bài kỹ thuật về "${b.keyword}" để kỹ sư thiết kế, giám sát, nhà thầu Việt Nam dùng làm tài liệu tham khảo.
Tìm tối đa 6 lượt. 5 lượt đầu chủ yếu bằng tiếng Anh, từ khóa ngắn, mỗi lượt một khía cạnh khác nhau (yêu cầu tiêu chuẩn; hướng dẫn lắp đặt của hãng thiết bị; số liệu, công thức; nghiệm thu, xử lý sự cố; quy chuẩn Việt Nam nếu liên quan).
Ưu tiên nguồn: tổ chức tiêu chuẩn, cơ quan nhà nước, tài liệu kỹ thuật/application note/installation manual của hãng thiết bị (ví dụ TI, ABB, Siemens, Honeywell, Schneider, Trane), hiệp hội ngành, trường đại học. Không dùng blog bán hàng, hãng cáp Việt Nam, mạng xã hội, quy định riêng của một thành phố/hạt nước ngoài.
Tiêu chuẩn phải là bản ĐANG HIỆU LỰC: chủ đề có tiêu chuẩn/quy chuẩn Việt Nam thì dành ít nhất một lượt tìm bản mới nhất; bản cũ đã bị thay thì không lấy số liệu. Ưu tiên tài liệu của hãng thiết bị đang dùng nhiều ở Việt Nam.
Trả về:
- sources: 5–10 nguồn đã thấy trong kết quả tìm kiếm; url chép đúng từng ký tự; title viết gọn kèm tên tổ chức.
- facts: 15–22 dữ kiện quan trọng nhất, mỗi dữ kiện một câu tiếng Việt ≤35 từ viết bằng lời của bạn, có CON SỐ + đơn vị + điều kiện áp dụng, source = số nguồn. Chỉ ghi điều thật sự có trong kết quả tìm kiếm; không chắc thì bỏ. Nguồn mâu thuẫn thì ghi cả hai.
- standards: mã tiêu chuẩn ngành liên quan, note nói nó quy định gì.
- formulas: công thức tính dùng được (ghi rõ đơn vị từng đại lượng), use: ra quyết định gì.
- acceptance: phép đo nghiệm thu, giá trị đạt bằng số, không đạt thì nghi gì trước.
- mistakes: lỗi thi công hoặc điều người trong nghề hay hiểu sai, kèm giải thích đúng.
- questions: 3–5 câu hỏi thật của kỹ sư về chủ đề này.
- serp (lượt tìm thứ 6, đúng cụm "${b.keyword}" bằng tiếng Việt như người dùng Google ở Việt Nam): top = 5–8 bài tiếng Việt đang đứng đầu (title, url chép đúng); questions = câu người tìm hay hỏi mà các bài này trả lời hoặc bỏ sót; gaps = điều kỹ sư cần mà các bài này còn thiếu hoặc nói sai/chung chung. Chỉ để chọn góc viết: không lấy số liệu từ các bài này, không đổi chủ đề.
Viết gọn: standards ≤6, formulas ≤5, acceptance ≤8, mistakes ≤6, mỗi mục ≤35 từ. Giữa các lượt tìm không viết bình luận.${business ? "\nĐây là bài cho đại lý/nhà phân phối: thay phần công thức và nghiệm thu bằng số liệu thị trường, tiêu chí chọn nguồn hàng, hồ sơ pháp lý sản phẩm, rủi ro tồn kho." : ""}${b.ceo_note ? `\nYÊU CẦU CỦA CEO cho bài này: ${b.ceo_note}` : ""}`,
    data: { keyword: b.keyword, audience: b.audience, outline: b.outline },
    schema: Out, toolName: "article_research",
    mock: () => ({ sources: [{ n: 1, title: "Nguồn mô phỏng", url: "https://example.org/mock" }], facts: [{ statement: "Dữ kiện mô phỏng 1 mm²", source: 1 }], search_results: [{ url: "https://example.org/mock", title: "Nguồn mô phỏng" }] }),
  });
  let gen = await ask(v3.research_cheap_first ? "cheap" : "strong");
  if (v3.research_cheap_first && gen.mode !== "unavailable" && gen.mode !== "mock" && !goodResearch(cleanResearch(gen.output)) && h.usage.calls < (h.config.max_llm_calls ?? 2)) gen = await ask("strong");
  if (gen.mode === "unavailable") return out({ status: "blocked", summary: `Chưa nghiên cứu được (${gen.reason}) — chưa viết bài (không ghi "xong" khi chưa làm được).`, warnings: [gen.reason] });
  const pack = cleanResearch(gen.output);
  if (gen.mode !== "mock" && pack.sources.length < MIN_SOURCES) {
    return out({ status: "blocked", summary: `Chỉ tìm được ${pack.sources.length} nguồn kỹ thuật tin cậy cho "${b.keyword}" (cần ít nhất ${MIN_SOURCES}) — chưa viết để tránh bài hời hợt.`,
      missing_inputs: ["Tài liệu kỹ thuật tin cậy cho chủ đề này"], proposed_actions: [{ type: "update_brief", owner_role: "marketing", due_in_hours: 48, description: `Đổi từ khóa "${b.keyword}" rõ hơn về kỹ thuật rồi chạy lại.` }] });
  }
  const aid = await h.db(async (c) => {
    if (v3.enabled && gen.mode !== "mock") await remember(c, h.orgId, b.keyword, pack.facts.flatMap((f) => { const s = pack.sources.find((x) => x.n === f.source); return s?.url ? [{ fact: f.statement, source_url: s.url, source_title: s.title }] : []; }), h.actor, h.task.id);
    return saveArtifact(c, h, "article_research", `Nghiên cứu: ${b.keyword}`, pack);
  });
  return out({ status: "succeeded", summary: `Nghiên cứu "${b.keyword}": ${pack.sources.length} nguồn, ${pack.facts.length} dữ kiện có số liệu, ${pack.formulas.length} công thức.`, artifacts: [{ kind: "article_research", title: b.keyword, ref: aid }] });
};
