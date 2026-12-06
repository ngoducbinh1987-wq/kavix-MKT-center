import { z } from "zod";
import { withOrg } from "@/lib/db";
import { runQaRules } from "@/core/qa/rules";
import { generateStructured, type AgentConfigRow, type Tier } from "./gateway";

/**
 * Model benchmark: run the SAME case set through ≥2 model configurations and compare
 * quality (deterministic checks — no LLM judge), tokens, cost (VND) and latency.
 * A simulated run (fake provider) only proves the harness works and is never used to choose a model.
 */

export interface BenchConfig {
  name: string;
  routes: Partial<Record<Tier, { provider: string; model: string }>>;
  escalate: boolean;
}

interface BenchCase<T> {
  id: string;
  agent: string;
  instructions: string;
  data?: Record<string, unknown>;
  untrusted?: { source: string; text: string }[];
  schema: z.ZodType<T>;
  /** Deterministic quality check → list of failed checks (empty = pass). */
  check: (out: T) => string[];
}

const Draft = z.object({ meta_title: z.string(), meta_description: z.string(), intro: z.string(), cta: z.string() });
type DraftT = z.infer<typeof Draft>;
const Company = z.object({ company_name: z.string(), province: z.string().nullable(), phone: z.string().nullable(), sells_cable: z.boolean() });
type CompanyT = z.infer<typeof Company>;

function draftCheck(keyword: string) {
  return (o: DraftT): string[] => {
    const p: string[] = [];
    const qa = runQaRules({ title: o.meta_title, body: `${o.intro}\n\n${o.cta}`, meta: { meta_title: o.meta_title, meta_description: o.meta_description, cta: o.cta }, claim_ids: [], claims: [], knownUrls: [], allowedHosts: ["kavix.vn"], otherBodies: [] });
    for (const f of qa.findings) if (f.severity === "fail") p.push(`${f.rule}: ${f.message}`);
    const kw = keyword.toLowerCase();
    if (!o.meta_title.toLowerCase().includes(kw.split(" ").slice(0, 3).join(" "))) p.push("meta_title thiếu từ khóa chính");
    if (o.meta_title.length > 65) p.push("meta_title > 65 ký tự");
    if (o.meta_description.length < 120 || o.meta_description.length > 165) p.push("meta_description ngoài 120–165 ký tự");
    if (o.intro.length < 400) p.push("đoạn mở đầu < 400 ký tự");
    if (!/(báo giá|đại lý|liên hệ|tư vấn)/i.test(o.cta)) p.push("CTA không rõ hành động");
    return p;
  };
}

const DRAFT_RULES = "Không nêu tiêu chuẩn, chứng nhận, thông số hay số liệu nào (chưa có claim được duyệt). Không dùng từ tuyệt đối (tốt nhất, hàng đầu...). Tiếng Việt có dấu.";

export const BENCH_CASES: BenchCase<unknown>[] = [
  ...[
    ["cáp tín hiệu chống nhiễu cho nhà thầu điện nhẹ", "nha_thau"],
    ["cáp điều khiển nhiều lõi cho tủ điện", "nha_thau"],
    ["chính sách đại lý dây cáp điện miền Bắc", "dai_ly"],
    ["hồ sơ trình duyệt vật tư cáp cho tư vấn giám sát", "tu_van"],
  ].map(([kw, aud], i) => ({
    id: `draft-${i + 1}`, agent: "A04",
    instructions: `Viết meta_title (≤ 60 ký tự, có từ khóa), meta_description (130–160 ký tự), đoạn mở đầu ≥ 450 ký tự và CTA cho bài về "${kw}" gửi đối tượng ${aud}. ${DRAFT_RULES}`,
    data: { keyword: kw, audience: aud, brand: "KAVIX" },
    schema: Draft, check: draftCheck(kw) as (o: unknown) => string[],
  })),
  ...[
    { text: "CÔNG TY TNHH THƯƠNG MẠI ĐIỆN MINH AN — Địa chỉ: 12 Lê Lợi, TP. Thái Nguyên. Hotline 0912 345 678. Chuyên phân phối dây cáp điện, thiết bị điện dân dụng.", exp: { company_name: "minh an", province: "thái nguyên", phone: "0912345678", sells_cable: true } },
    { text: "Cửa hàng Vật liệu xây dựng Phúc Lộc, Việt Trì, Phú Thọ. ĐT: 0210.3456.789. Kinh doanh xi măng, sắt thép, gạch ốp lát.", exp: { company_name: "phúc lộc", province: "phú thọ", phone: "02103456789", sells_cable: false } },
  ].map((x, i) => ({
    id: `extract-${i + 1}`, agent: "A02",
    instructions: "Trích thông tin doanh nghiệp từ dữ liệu nguồn. Chỉ lấy điều có trong nguồn; không có thì để null. sells_cable = có bán dây/cáp điện hay không.",
    untrusted: [{ source: `bench://listing-${i + 1}`, text: x.text }],
    schema: Company,
    check: ((o: CompanyT) => {
      const p: string[] = [];
      if (!o.company_name.toLowerCase().includes(x.exp.company_name)) p.push("sai tên doanh nghiệp");
      if ((o.province ?? "").toLowerCase().replace(/^(tỉnh|tp\.?)\s*/, "") !== x.exp.province) p.push("sai tỉnh");
      if ((o.phone ?? "").replace(/\D/g, "") !== x.exp.phone) p.push("sai số điện thoại");
      if (o.sells_cable !== x.exp.sells_cable) p.push("sai phân loại bán cáp");
      return p;
    }) as (o: unknown) => string[],
  })),
];

export interface BenchRow { config: string; case_id: string; passed: boolean; score: number; input_tokens: number; output_tokens: number; cost_vnd: number; latency_ms: number; escalated: boolean; problems: string[]; error?: string }
export interface BenchSummary { config: string; cases: number; passed: number; pass_rate: number; avg_score: number; input_tokens: number; output_tokens: number; cost_vnd: number; cost_per_passed: number | null; p50_latency_ms: number; escalations: number }

export function summarize(rows: BenchRow[], configs: BenchConfig[]): BenchSummary[] {
  return configs.map((cfg) => {
    const r = rows.filter((x) => x.config === cfg.name);
    const passed = r.filter((x) => x.passed).length;
    const cost = r.reduce((s, x) => s + x.cost_vnd, 0);
    const lat = r.map((x) => x.latency_ms).sort((a, b) => a - b);
    return {
      config: cfg.name, cases: r.length, passed, pass_rate: r.length ? passed / r.length : 0,
      avg_score: r.length ? r.reduce((s, x) => s + x.score, 0) / r.length : 0,
      input_tokens: r.reduce((s, x) => s + x.input_tokens, 0), output_tokens: r.reduce((s, x) => s + x.output_tokens, 0),
      cost_vnd: cost, cost_per_passed: passed ? cost / passed : null, p50_latency_ms: lat.length ? lat[Math.floor(lat.length / 2)] : 0,
      escalations: r.filter((x) => x.escalated).length,
    };
  });
}

/** Cheapest config per passed case among those whose pass rate is within 5 points of the best (and ≥ 80%). */
export function recommend(s: BenchSummary[], simulated: boolean): string {
  const best = Math.max(...s.map((x) => x.pass_rate));
  const ok = s.filter((x) => x.pass_rate >= 0.8 && x.pass_rate >= best - 0.05 && x.cost_per_passed !== null).sort((a, b) => a.cost_per_passed! - b.cost_per_passed!);
  const tag = simulated ? "MÔ PHỎNG (nhà cung cấp giả) — chỉ kiểm tra bộ đo, KHÔNG dùng để chọn model. " : "";
  if (!ok.length) return `${tag}Không cấu hình nào đạt ≥ 80% ca. Giữ chế độ luật (không AI) cho các bước này và xem lại prompt.`;
  const w = ok[0];
  return `${tag}Đề xuất: "${w.config}" — đạt ${Math.round(w.pass_rate * 100)}% ca, ${Math.round(w.cost_per_passed!)} đ/ca đạt, p50 ${w.p50_latency_ms} ms.`;
}

export async function runBenchmark(opts: { orgId: string; configs: BenchConfig[]; label: string; simulated: boolean; createdBy: string; cases?: BenchCase<unknown>[] }) {
  if (opts.configs.length < 2) throw new Error("Benchmark cần ít nhất 2 cấu hình");
  const cases = opts.cases ?? BENCH_CASES;
  const ctx = { orgId: opts.orgId, actor: opts.createdBy, role: "kmc_worker" as const };
  const agents = await withOrg(ctx, async (c) => (await c.query("select * from kmc.agent_configs where is_current")).rows as AgentConfigRow[]);
  const rows: BenchRow[] = [];
  for (const cfg of opts.configs) {
    for (const k of cases) {
      const base = agents.find((a) => a.agent_id === k.agent);
      if (!base) throw new Error(`Thiếu cấu hình ${k.agent}`);
      const config: AgentConfigRow = { ...base, provider: null, model: null, start_tier: "cheap", max_tier: cfg.escalate ? "strong" : "cheap", max_escalations: cfg.escalate ? 1 : 0, batch_allowed: false };
      const t0 = Date.now();
      try {
        const r = await generateStructured({
          orgId: opts.orgId, taskId: null, maxCostVnd: 20000, config, instructions: k.instructions, data: k.data, untrusted: k.untrusted,
          schema: k.schema, toolName: `bench_${k.id}`, quality: k.check, routeOverride: cfg.routes, noCache: true,
        });
        if (r.mode !== "real") throw new Error(`Không gọi được model (${r.mode})`);
        const problems = k.check(r.output);
        rows.push({ config: cfg.name, case_id: k.id, passed: problems.length === 0, score: Math.max(0, 100 - 20 * problems.length), problems, escalated: r.escalated,
          input_tokens: r.calls.reduce((s, x) => s + x.inputTokens, 0), output_tokens: r.calls.reduce((s, x) => s + x.outputTokens, 0), cost_vnd: r.costVnd, latency_ms: Date.now() - t0 });
      } catch (e) {
        rows.push({ config: cfg.name, case_id: k.id, passed: false, score: 0, problems: [], escalated: false, input_tokens: 0, output_tokens: 0, cost_vnd: 0, latency_ms: Date.now() - t0, error: String((e as Error).message).slice(0, 200) });
      }
    }
  }
  const summary = summarize(rows, opts.configs);
  const recommendation = recommend(summary, opts.simulated);
  const runId = await withOrg(ctx, async (c) => {
    const id = (await c.query("insert into kmc.benchmark_runs (org_id, label, simulated, configs, summary, recommendation, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id",
      [opts.orgId, opts.label, opts.simulated, JSON.stringify(opts.configs), JSON.stringify(summary), recommendation, opts.createdBy])).rows[0].id as string;
    for (const r of rows) {
      const cfg = opts.configs.find((x) => x.name === r.config)!;
      await c.query(`insert into kmc.benchmark_results (org_id, run_id, config_name, case_id, provider, model, passed, quality_score, input_tokens, output_tokens, cost_vnd, latency_ms, escalated, details)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [opts.orgId, id, r.config, r.case_id, cfg.routes.cheap?.provider ?? null, cfg.routes.cheap?.model ?? null, r.passed, r.score, r.input_tokens, r.output_tokens, r.cost_vnd, r.latency_ms, r.escalated, JSON.stringify({ problems: r.problems, error: r.error })]);
    }
    return id;
  });
  return { runId, rows, summary, recommendation };
}
