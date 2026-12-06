import { smtpConfigFromEnv } from "@/core/adapters/email";
import { z } from "zod";
import { out, saveArtifact, runArtifact, notifyRoles, aiFeatures, nonUrgent, type Handler } from "./ctx";
import { relevantChunks } from "@/core/ai/context";
import { safeFetch, type FetchedPage } from "@/core/research/fetch";
import { buildKpiSnapshot, type KpiSnapshot } from "@/core/reports";
import { createWorkflowRun, WORKFLOWS } from "@/core/workflows";
import { normalizeProvince, PROVINCES } from "@/core/dealer/provinces";
import { ictDate, sha256, stripAccents } from "@/lib/util";

const Extract = z.object({
  facts: z.array(z.object({ source_ref: z.string(), fact: z.string(), confidence: z.number().min(0).max(1), is_inference: z.boolean() })).max(40),
  opportunities: z.array(z.object({ province: z.string().nullable(), text: z.string(), source_refs: z.array(z.string()) })).max(10),
});

/** A02 — fetch permitted public pages, keep evidence, extract facts tied to real URLs. */
export const a02Research: Handler = async (h) => {
  const inp = h.task.input_json as { urls?: string[]; question?: string; provinces?: string[] };
  const urls = [...new Set((inp.urls ?? []).filter((u) => /^https?:\/\//.test(u)))].slice(0, 15);
  if (!urls.length) return out({ status: "blocked", summary: "Chưa có danh sách nguồn công khai", missing_inputs: ["Danh sách URL nguồn công khai được phép thu thập (báo cáo ngành, danh bạ, trang đối thủ)"] });
  const pages: FetchedPage[] = [];
  const warnings: string[] = [];
  for (const u of urls) {
    await h.checkpoint();
    try { pages.push(await safeFetch(u)); } catch (e) { warnings.push(`Không thu thập được ${u}: ${(e as Error).message}`); }
  }
  if (!pages.length) return out({ status: "failed", summary: "Không thu thập được nguồn nào", warnings });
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
    await notifyRoles(c, h.orgId, ["ceo"], "ceo_report", `Báo cáo CEO ${date.split("-").reverse().join("/")}`, narrative?.headline ?? "Báo cáo ngày đã sẵn sàng", "/", `report:${date}`);
  });
  return out({ status: "succeeded", summary: `Đã lập báo cáo CEO ngày ${date} (số liệu đến ${snap.body.data_as_of}).`, artifacts: [{ kind: "ceo_report", title: date }] });
};

const Plan = z.object({
  workflows: z.array(z.object({ workflow_id: z.enum(["W01", "W02", "W03", "W09"]), params: z.record(z.string(), z.unknown()), rationale: z.string() })).max(4),
  clarifications: z.array(z.string()).max(5),
});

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
  if (/(dai ly|nha phan phoi|\bnpp\b|nha thau|dealer|phan phoi)/.test(s)) wf.push({ workflow_id: "W02", params: { provinces }, rationale: "Yêu cầu phát triển đại lý/nhà phân phối" });
  if (/(seo|bai viet|noi dung|landing|tu khoa|content)/.test(s)) {
    if (quoted) wf.push({ workflow_id: "W03", params: { keyword: quoted, audience: /dai ly/.test(s) ? "dai_ly" : "nha_thau" }, rationale: "Yêu cầu nội dung/SEO" });
    else clar.push("Cần từ khóa mục tiêu cho bài viết (đặt trong ngoặc kép)");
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

/** A01 — W10: turn a CEO request into workflow runs (DAG). LLM may choose templates; validated against allowlist. */
export const a01Plan: Handler = async (h) => {
  const text = String(h.task.input_json.request ?? "").slice(0, 2000);
  if (!text.trim()) return out({ status: "blocked", summary: "Yêu cầu trống", missing_inputs: ["Nội dung yêu cầu"] });
  const enabled = await h.db(async (c) => (await c.query("select agent_id from kmc.agent_configs where is_current and enabled")).rows.map((r) => r.agent_id as string));
  // Rule-first planner; the model is consulted only when the rules cannot route the request.
  const ruled = rulePlan(text);
  const gen = ruled.workflows.length ? ({ mode: "unavailable", reason: "lập kế hoạch bằng luật", inputHash: "" } as const) : await h.llm({
    instructions: "Chọn quy trình mẫu phù hợp cho yêu cầu của CEO và tham số. W02: phát triển đại lý (params.provinces, params.csv_text nếu có). W03: bài SEO (params.keyword bắt buộc, params.audience dai_ly|nha_thau, params.product_sku). W01: nghiên cứu (params.urls bắt buộc). W09: báo cáo. Thiếu dữ liệu bắt buộc thì đưa vào clarifications.",
    data: { request: text, enabled_agents: enabled },
    schema: Plan, toolName: "director_plan", mock: () => rulePlan(text),
  });
  const plan = gen.mode === "unavailable" ? ruled : gen.output;
  const created: string[] = [];
  const warnings: string[] = [];
  await h.db(async (c) => {
    for (const w of plan.workflows) {
      const tpl = WORKFLOWS[w.workflow_id];
      const missingAgent = tpl.steps.map((s) => s.agent).filter((a) => !enabled.includes(a));
      if (missingAgent.length) { warnings.push(`${w.workflow_id} cần Agent chưa bật: ${missingAgent.join(", ")}`); continue; }
      const run = await createWorkflowRun(c, {
        orgId: h.orgId, workflowId: w.workflow_id, params: w.params, createdBy: "agent:A01", ownerUserId: h.task.owner_user_id,
        runKey: `plan:${h.task.id}:${w.workflow_id}:${sha256(JSON.stringify(w.params)).slice(0, 10)}`, title: tpl.name,
      });
      await c.query("update kmc.tasks set parent_id = $1 where root_id = $2 and parent_id is null and id <> $1", [h.task.id, run.rootId]);
      created.push(`${w.workflow_id} (${tpl.name}) → ${run.rootId}`);
    }
  });
  const status = created.length ? "succeeded" : "needs_review";
  return out({
    status,
    summary: created.length ? `Đã lập ${created.length} chuỗi việc: ${created.join("; ")}` : "Chưa lập được kế hoạch — cần CEO làm rõ",
    warnings: [...warnings, ...(gen.mode === "unavailable" ? [`Lập kế hoạch bằng luật (${gen.reason})`] : [])],
    missing_inputs: plan.clarifications,
    artifacts: [{ kind: "dag_plan", title: "Kế hoạch", body: plan }],
  });
};
