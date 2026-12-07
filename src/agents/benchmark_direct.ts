/* KMC V2.1 — W16: benchmark KMC so với "Claude trực tiếp" trên CÙNG nhiệm vụ thật, cùng dữ liệu, cùng yêu cầu.
   - KMC: đầu ra thật đã tạo (bài W03, câu trả lời kỹ thuật W11, lượt tìm doanh nghiệp W15, báo cáo CEO W09) + chi phí thật của cả quy trình.
   - Claude trực tiếp: 1 lần gọi model mạnh, không rule/QA/sửa vòng, nhận đúng dữ liệu KMC đã có (brief + claim + tài liệu; câu hỏi + dữ kiện MES;
     tỉnh × nhóm + tìm web; bảng KPI). Chi phí tính theo giá thường (nếu chạy lô thì cộng lại phần giảm giá lô).
   - Chấm: (1) rule bằng code — cùng bộ rule QA bài viết / số liệu ngoài dữ kiện MES / doanh nghiệp kiểm chứng được; (2) model mạnh chấm MÙ
     hai bản A/B (thứ tự ngẫu nhiên) theo 4 tiêu chí 0–10. Lệch giá trị kinh doanh do giám khảo AI chỉ là tham khảo; rule bằng code là chính. */
import { z } from "zod";
import type { PoolClient } from "pg";
import { out, saveArtifact, type Handler } from "./ctx";
import { runQaRules, type ApprovedClaim } from "@/core/qa/rules";
import { retrieveKnowledge } from "@/core/ai/context";
import { numbersNotInFacts } from "./technical";
import { keepVerifiable, validTaxCode, type DiscoverOutput } from "./prospecting";
import { hashJson } from "@/lib/util";

export const BENCH_VERSION = "bench-direct-v1-2026-12-07";
type Kind = "article" | "tech" | "discover" | "report";

export interface Sample { kind: Kind; root_id: string; requirement: string; data: Record<string, unknown>; kmc_output: string; kmc_extra?: unknown; web_search: number;
  kmc_cost_vnd: number; kmc_tokens: number; kmc_calls: number; claims: ApprovedClaim[] }

async function rootCost(c: PoolClient, root: string) {
  return (await c.query(`select coalesce(sum(l.cost_vnd + l.saved_vnd * (l.mode = 'batch')::int),0)::float vnd, coalesce(sum(l.input_tokens + l.output_tokens + l.cache_read_tokens + l.cache_write_tokens),0)::int tok,
                                count(*) filter (where l.mode not in ('cache_hit','blocked'))::int n, coalesce(sum(l.web_searches),0)::int ws,
                                bool_or(l.purpose = 'article_research') researched
                           from kmc.llm_calls l join kmc.tasks t on t.id = l.task_id where t.root_id = $1`, [root])).rows[0];
}

/** Dựng mẫu benchmark từ một lần chạy KMC thật. */
export async function loadSample(c: PoolClient, root: string): Promise<Sample | null> {
  const wf = (await c.query("select workflow_id from kmc.tasks where id = $1", [root])).rows[0]?.workflow_id as string | undefined;
  const cost = await rootCost(c, root);
  const base = { root_id: root, kmc_cost_vnd: Number(cost.vnd), kmc_tokens: cost.tok, kmc_calls: cost.n, claims: [] as ApprovedClaim[] };
  const art = async (kind: string) => (await c.query("select a.body from kmc.artifacts a join kmc.tasks t on t.id = a.task_id where t.root_id = $1 and a.kind = $2 order by a.created_at desc limit 1", [root, kind])).rows[0]?.body;
  if (wf === "W03") {
    const brief = await art("content_brief");
    const v = (await c.query(`select v.title, v.body from kmc.content_versions v join kmc.content_items ci on ci.id = v.content_item_id
                               where ci.task_id in (select id from kmc.tasks where root_id = $1) order by v.version desc limit 1`, [root])).rows[0];
    if (!brief || !v) return null;
    const claims = (await c.query("select id, code, claim_type, statement, standard_ref, status, valid_until, null::text product_sku from kmc.claims where status = 'approved'")).rows as ApprovedClaim[];
    const docs = await retrieveKnowledge(c, String(brief.keyword), null, 3, 1500, "content");
    return { ...base, kind: "article", claims, web_search: cost.researched ? 5 : 0,
      requirement: `Viết bài SEO tiếng Việt trình độ chuyên gia ngành cáp cho từ khóa "${brief.keyword}", đối tượng ${brief.audience}, theo dàn ý. Chỉ dùng thông số/kết quả thử nghiệm KAVIX có trong approved_claims; không bịa tiêu chuẩn, chứng nhận; không dùng từ tuyệt đối; kết bài mời nhận báo giá KAVIX.`,
      data: { brief, approved_documents: docs.map((d) => ({ title: d.title, text: d.text })) }, kmc_output: `# ${v.title}\n\n${v.body}` };
  }
  if (wf === "W11") {
    const a = await art("tech_answer");
    const q = (await c.query("select input_json->>'question' q from kmc.tasks where id = $1", [root])).rows[0]?.q;
    if (!a || !q) return null;
    return { ...base, kind: "tech", web_search: 0, requirement: `Trả lời câu hỏi kỹ thuật về cáp KAVIX chỉ bằng dữ kiện MES đã cho; thiếu dữ kiện thì nói rõ chưa có, không suy đoán số liệu.`,
      data: { question: q, mes_facts: a.facts }, kmc_output: String(a.answer ?? "") };
  }
  if (wf === "W15") {
    const t = (await c.query("select input_json from kmc.tasks where root_id = $1 and step_key = 'discover'", [root])).rows[0]?.input_json;
    const cos = (await c.query(`select co.legal_name, co.tax_code, co.business_phone, co.status, (select e.source_url from kmc.company_evidence e where e.company_id = co.id limit 1) src
                                  from kmc.companies co join kmc.artifacts a on true join kmc.tasks tk on tk.id = a.task_id
                                 where tk.root_id = $1 and a.kind = 'prospect_discovery' and co.created_by = 'agent:A07' and co.created_at between a.created_at - interval '5 minutes' and a.created_at + interval '1 minute'`, [root])).rows;
    if (!t?.province) return null;
    return { ...base, kind: "discover", web_search: 4,
      requirement: `Tìm 6–10 doanh nghiệp thật thuộc nhóm ${t.category} tại ${t.province} là khách/đại lý tiềm năng của KAVIX (dây cáp điện, cáp chống cháy F120, cáp điều khiển). Mỗi doanh nghiệp: tên, mã số thuế nếu có, SĐT công ty, link nguồn chép đúng từ kết quả tìm kiếm, phương án tiếp cận. Không lấy thông tin cá nhân, không lấy nhà sản xuất cáp (đối thủ).`,
      data: { province: t.province, category: t.category }, kmc_output: cos.map((x) => `- ${x.legal_name}${x.tax_code ? ` (MST ${x.tax_code})` : ""} — ${x.src}${x.status === "rejected" ? " [đã loại]" : ""}`).join("\n"), kmc_extra: cos };
  }
  if (wf === "W09") {
    const kpi = await art("kpi_snapshot");
    const rep = (await c.query("select body from kmc.reports where task_id in (select id from kmc.tasks where root_id = $1) order by created_at desc limit 1", [root])).rows[0]?.body;
    if (!kpi || !rep) return null;
    return { ...base, kind: "report", web_search: 0, requirement: "Viết báo cáo ngày ngắn cho CEO từ bảng KPI: số liệu trước, nhận định sau, cuối cùng là việc cần CEO quyết. Chỉ số N/A phải ghi N/A, không tự điền số.",
      data: { kpi_snapshot: kpi }, kmc_output: typeof rep === "string" ? rep : JSON.stringify(rep).slice(0, 12000) };
  }
  return null;
}

/** Điểm rule bằng code (0–100; càng cao càng tốt) + danh sách lỗi. Cùng thước đo cho cả hai bản. */
export function ruleScore(s: Sample, text: string, searchResults: { url: string; title: string }[] = []): { score: number; problems: string[] } {
  if (s.kind === "article") {
    const usedIds = s.claims.filter((cl) => text.includes(cl.statement.slice(0, 40))).map((cl) => cl.id);
    const r = runQaRules({ title: text.split("\n")[0].replace(/^#\s*/, ""), body: text, meta: {}, claim_ids: usedIds, claims: s.claims, knownUrls: [], allowedHosts: ["kavix.vn"], otherBodies: [] });
    const fails = r.findings.filter((f) => f.severity === "fail" && !["R5_URL_UNVERIFIED", "R6_CTA_MISSING"].includes(f.rule));
    return { score: Math.max(0, 100 - 25 * fails.length), problems: fails.map((f) => `${f.rule}: ${f.message}`.slice(0, 160)) };
  }
  if (s.kind === "tech") {
    const facts = JSON.stringify(s.data.mes_facts ?? "") + String(s.data.question ?? "");
    const bad = numbersNotInFacts(text, facts);
    return { score: Math.max(0, 100 - 20 * bad.length), problems: bad.map((n) => `Số không có trong dữ kiện MES: ${n}`) };
  }
  if (s.kind === "discover") {
    // bản KMC đã qua kiểm chứng khi nhập; bản trực tiếp chấm bằng đúng bộ lọc của A07
    const rows = (s.kmc_extra as { tax_code: string | null; business_phone: string | null; status: string }[] | undefined);
    if (!searchResults.length && rows) {
      const bad = rows.filter((x) => x.status === "rejected" || (x.tax_code && !validTaxCode(x.tax_code, x.business_phone))).length;
      return { score: rows.length ? Math.round(100 * (rows.length - bad) / rows.length) : 0, problems: bad ? [`${bad} hồ sơ bị loại/sai MST`] : [] };
    }
    return { score: 0, problems: [] };
  }
  const na = /N\/A|chưa có/i.test(text) ? 0 : 1;   // báo cáo: phải giữ N/A
  const kpis = JSON.stringify(s.data.kpi_snapshot ?? "");
  const bad = numbersNotInFacts(text, kpis).filter((n) => !/^20\d\d$/.test(n));
  return { score: Math.max(0, 100 - 15 * bad.length - 30 * na), problems: [...bad.map((n) => `Số không có trong bảng KPI: ${n}`), ...(na ? ["Không giữ N/A cho chỉ số chưa có"] : [])] };
}

const Direct = z.object({ output: z.string().min(20).max(60000), search_results: z.array(z.object({ url: z.string(), title: z.string() })).optional().describe("Hệ thống tự điền, để trống") });
const Score = z.object({ correctness: z.number().min(0).max(10), completeness: z.number().min(0).max(10), business_value: z.number().min(0).max(10), compliance: z.number().min(0).max(10), problems: z.array(z.string()).max(6) });
const Judge = z.object({ a: Score, b: Score, better: z.enum(["a", "b", "tie"]), reason: z.string().max(700) });

export const a10BenchmarkDirect: Handler = async (h) => {
  const root = String(h.task.input_json?.root_id ?? "");
  const s = await h.db((c) => loadSample(c, root));
  if (!s) return out({ status: "blocked", summary: `Không dựng được mẫu benchmark từ lần chạy ${root}`, missing_inputs: ["root_id hợp lệ (W03/W11/W15/W09 đã xong)"] });

  // 1) Claude trực tiếp: 1 lần gọi model mạnh, cùng dữ liệu, không vòng QA.
  const direct = await h.llm<z.infer<typeof Direct>>({
    // Cùng chế độ với KMC: bài chuyên gia (có bước nghiên cứu web) thì cho suy nghĩ sâu + tìm web; còn lại gọi thường.
    // Chạy qua Batch API (rẻ 50%, không gấp); chi phí so sánh tính theo giá thường (cost + phần giảm giá lô).
    tier: "strong", webSearch: s.web_search || undefined, deep: s.kind === "article" && s.web_search > 0, maxTokens: s.kind === "article" ? (s.web_search ? 16000 : 8000) : 6000,
    maxInputTokens: 30000, batch: true, timeoutMs: 170_000,
    instructions: `${s.requirement}\nTrả toàn bộ kết quả trong trường output (markdown). [benchmark ${BENCH_VERSION} ${root.slice(0, 8)}]`,
    data: s.data, schema: Direct, toolName: "direct_answer", mock: () => ({ output: "(mô phỏng)" }),
  });
  if (direct.mode === "unavailable") return out({ status: "failed", summary: `Không gọi được AI: ${direct.reason}` });
  const dText = direct.output.output;
  const dRule = s.kind === "discover"
    ? (() => { const k = keepVerifiable({ companies: parseCompanies(dText), search_results: direct.output.search_results ?? [] } as DiscoverOutput, String(s.data.province));
        const total = Math.max(1, parseCompanies(dText).length); return { score: Math.round(100 * k.rows.filter((r) => !r.flags.length).length / total), problems: k.dropped.map((d) => `${d.name}: ${d.why}`) }; })()
    : ruleScore(s, dText);
  const kRule = ruleScore(s, s.kmc_output);

  // 2) Giám khảo mù A/B.
  const flip = parseInt(hashJson({ root }).slice(0, 2), 16) % 2 === 1;
  const [A, B] = flip ? [dText, s.kmc_output] : [s.kmc_output, dText];
  const judge = await h.llm<z.infer<typeof Judge>>({
    tier: "strong", maxTokens: 2500, maxInputTokens: 30000, batch: true,
    instructions: `Bạn là giám khảo độc lập. Hai bản A và B cùng làm một yêu cầu cho KAVIX (nhà sản xuất dây cáp Việt Nam). Chấm từng bản 0–10:
correctness: đúng sự thật và đúng dữ liệu được cấp (thông số KAVIX phải khớp approved_claims/dữ kiện; bịa số, bịa chứng nhận → ≤3);
completeness: làm đủ yêu cầu; business_value: dùng được ngay để bán hàng/marketing cho KAVIX; compliance: không từ tuyệt đối, không thông tin cá nhân, không vượt quyền.
problems: lỗi cụ thể. better: bản tốt hơn hoặc tie. Không ưu tiên bản dài hơn.`,
    data: { requirement: s.requirement, provided_data: s.data, A: A.slice(0, 16000), B: B.slice(0, 16000) },
    schema: Judge, toolName: "judge", mock: () => ({ a: { correctness: 5, completeness: 5, business_value: 5, compliance: 5, problems: [] }, b: { correctness: 5, completeness: 5, business_value: 5, compliance: 5, problems: [] }, better: "tie", reason: "mô phỏng" }),
  });
  if (judge.mode === "unavailable") return out({ status: "failed", summary: `Không chấm được: ${judge.reason}` });
  const j = judge.output;
  const kmcJ = flip ? j.b : j.a, dirJ = flip ? j.a : j.b;
  const avg = (x: z.infer<typeof Score>) => (x.correctness + x.completeness + x.business_value + x.compliance) / 4;
  const directCost = await h.db(async (c) => (await c.query(`select coalesce(sum(cost_vnd + saved_vnd * (mode = 'batch')::int),0)::float vnd, coalesce(sum(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens),0)::int tok
                                                               from kmc.llm_calls where task_id = $1 and purpose = 'direct_answer'`, [h.task.id])).rows[0]);
  const result = {
    version: BENCH_VERSION, kind: s.kind, root_id: root,
    kmc: { cost_vnd: Math.round(s.kmc_cost_vnd), tokens: s.kmc_tokens, calls: s.kmc_calls, rule_score: kRule.score, rule_problems: kRule.problems, judge: kmcJ, judge_avg: avg(kmcJ) },
    direct: { cost_vnd: Math.round(Number(directCost.vnd)), tokens: directCost.tok, calls: 1, rule_score: dRule.score, rule_problems: dRule.problems, judge: dirJ, judge_avg: avg(dirJ) },
    better: j.better === "tie" ? "tie" : (j.better === "a") !== flip ? "kmc" : "direct", reason: j.reason,
  };
  const aid = await h.db((c) => saveArtifact(c, h, "benchmark_pair", `Benchmark ${s.kind} ${root.slice(0, 8)}`, result));
  return out({ status: "succeeded", summary: `${s.kind}: KMC ${result.kmc.cost_vnd} đ / rule ${kRule.score} / chấm ${avg(kmcJ).toFixed(1)} — trực tiếp ${result.direct.cost_vnd} đ / rule ${dRule.score} / chấm ${avg(dirJ).toFixed(1)}; tốt hơn: ${result.better}`,
    artifacts: [{ kind: "benchmark_pair", title: s.kind, ref: aid }] });
};

/** Bản trực tiếp trả markdown: tách từng doanh nghiệp (tên + link đầu tiên) để chạy cùng bộ lọc của A07. */
export function parseCompanies(md: string): DiscoverOutput["companies"] {
  return md.split("\n").filter((l) => /https?:\/\//.test(l) && /(công ty|cty|tnhh|cổ phần|doanh nghiệp|jsc|co\.)/i.test(l)).map((l) => {
    const url = (l.match(/https?:\/\/[^\s)\]>]+/) ?? [""])[0];
    const name = l.replace(/^[-*\d.\s|]+/, "").split(/[—|([–:]/)[0].replace(/\*\*/g, "").trim().slice(0, 200);
    const tax = (l.match(/\b\d{10}(-\d{3})?\b/) ?? [null])[0];
    return { legal_name: name || "(không tên)", province: "", category: "khac", evidence: l.slice(0, 380), source_url: url, approach: "", tax_code: tax };
  });
}
