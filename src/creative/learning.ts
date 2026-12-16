/* Creative Learning (§XIV) — học từ 4 nguồn: phản hồi GPT, phản hồi CEO/Marketing, ảnh được chọn dùng, hiệu quả bài đăng (content_scores của V4 performance).
   Không huấn luyện lại model; không tự đổi bộ nhận diện/Product Master/chứng nhận/chính sách. Kết quả là ĐỀ XUẤT Creative Playbook có phiên bản
   (status proposal) — chỉ người duyệt mới thành 'active'; A13 đọc Playbook active khi thiết kế (designer.ts). Cần ≥ 3 bằng chứng mỗi quy tắc. */
import type { PoolClient } from "pg";
import { AppError } from "@/lib/util";
import { TEMPLATE_BY_ID } from "./templates";
import { STYLE_BY_ID } from "./styles";

export const MIN_EVIDENCE = 3;

/** Đồng bộ hiệu quả: ảnh đã gắn bài (creative_asset_links.content_item_id) ↔ bài đã đăng (content_units) ↔ điểm 7/28 ngày (content_scores). Không có số → để trống. */
export async function syncPerformance(c: PoolClient, orgId: string): Promise<number> {
  const rows = (await c.query(
    `select l.asset_id, u.id unit_id, u.channel, max(case when s.window_days = 7 then s.score end) s7, max(case when s.window_days = 28 then s.score end) s28
       from kmc.creative_asset_links l join kmc.content_units u on u.content_item_id = l.content_item_id left join kmc.content_scores s on s.unit_id = u.id
      group by l.asset_id, u.id, u.channel`)).rows;
  let n = 0;
  for (const r of rows) {
    if (r.s7 === null && r.s28 === null) continue;
    const perf = { unit_id: r.unit_id, channel: r.channel, score_7: r.s7 === null ? null : Number(r.s7), score_28: r.s28 === null ? null : Number(r.s28), synced_at: new Date().toISOString() };
    const changed = (await c.query("update kmc.media_assets set performance = performance || $2 where id = $1 and (performance->>'unit_id' is distinct from $3 or (performance->>'score_28') is distinct from $4::text) returning id",
      [r.asset_id, JSON.stringify(perf), r.unit_id, perf.score_28 === null ? null : String(perf.score_28)])).rowCount;
    if (changed) {
      await c.query(`insert into kmc.creative_feedback (org_id, source, pattern_type, asset_id, template_id, style_id, concept_id, note, evidence, data_confidence)
        select $1,'performance',case when coalesce($3::numeric,$2::numeric) >= 120 then 'successful' when coalesce($3::numeric,$2::numeric) < 80 then 'failed' else 'concept' end, m.id, m.template_id, m.style_id, m.concept_id,
               'Điểm bài đăng ' || coalesce('28 ngày ' || $3::text, '7 ngày ' || $2::text) || ' (100 = trung vị kênh)', $4, case when $3::numeric is not null then 'medium' else 'low' end
          from kmc.media_assets m where m.id = $5`, [orgId, perf.score_7, perf.score_28, JSON.stringify(perf), r.asset_id]);
      n++;
    }
  }
  return n;
}

export interface PatternRow { key: string; label: string; n: number; approved: number; avg_gpt: number | null; avg_perf: number | null; issues: string[] }

/** Tổng hợp theo template + phong cách: tỉ lệ duyệt, điểm GPT TB, điểm hiệu quả TB, lỗi lặp lại. */
export async function learningSummary(c: PoolClient): Promise<{ templates: PatternRow[]; styles: PatternRow[]; repeated_issues: { note: string; n: number }[]; sources: Record<string, number> }> {
  const agg = async (col: "template_id" | "style_id") => (await c.query(
    `select m.${col} k, count(*)::int n, count(*) filter (where m.review_status = 'approved')::int approved, round(avg(m.gpt_score))::int avg_gpt,
            round(avg(coalesce((m.performance->>'score_28')::numeric, (m.performance->>'score_7')::numeric)))::int avg_perf
       from kmc.media_assets m where m.source = 'creative' and m.${col} is not null group by m.${col} order by n desc`)).rows.map((r) => ({
    key: r.k, label: col === "template_id" ? (TEMPLATE_BY_ID[r.k]?.name ?? r.k) : (STYLE_BY_ID[r.k]?.name ?? r.k), n: r.n, approved: r.approved, avg_gpt: r.avg_gpt, avg_perf: r.avg_perf, issues: [] as string[] }));
  const issues = (await c.query(
    `select i->>'description' note, count(*)::int n from kmc.creative_reviews r cross join lateral jsonb_array_elements(coalesce(r.result->'issues','[]')) i
      where r.reviewer = 'openai' group by 1 having count(*) >= 2 order by 2 desc limit 10`)).rows;
  const sources = Object.fromEntries((await c.query("select source, count(*)::int n from kmc.creative_feedback group by source")).rows.map((r) => [r.source, r.n]));
  return { templates: await agg("template_id"), styles: await agg("style_id"), repeated_issues: issues, sources };
}

export interface PlaybookRule { id: string; rule: string; evidence_count: number; source: string; applies_to: string }

/** Rút quy tắc từ bằng chứng (≥ 3). Thuần — dùng cho kiểm thử. */
export function deriveRules(s: Awaited<ReturnType<typeof learningSummary>>): PlaybookRule[] {
  const rules: PlaybookRule[] = [];
  for (const t of s.templates) {
    if (t.n >= MIN_EVIDENCE && t.avg_gpt !== null && t.avg_gpt >= 92 && t.approved / t.n >= 0.6) rules.push({ id: `tpl-good-${t.key}`, rule: `Ưu tiên template "${t.label}" (GPT TB ${t.avg_gpt}/100, duyệt ${t.approved}/${t.n})`, evidence_count: t.n, source: "gpt_review", applies_to: `template:${t.key}` });
    if (t.n >= MIN_EVIDENCE && t.approved === 0) rules.push({ id: `tpl-weak-${t.key}`, rule: `Hạn chế template "${t.label}" (0/${t.n} ảnh được duyệt) cho tới khi sửa bố cục`, evidence_count: t.n, source: "gpt_review", applies_to: `template:${t.key}` });
    if (t.n >= MIN_EVIDENCE && t.avg_perf !== null && t.avg_perf >= 120) rules.push({ id: `tpl-perf-${t.key}`, rule: `Template "${t.label}" có hiệu quả bài đăng TB ${t.avg_perf} (100 = trung vị) — dùng cho bài chủ lực`, evidence_count: t.n, source: "performance", applies_to: `template:${t.key}` });
  }
  for (const i of s.repeated_issues) if (i.n >= MIN_EVIDENCE) rules.push({ id: `issue-${i.note.slice(0, 24)}`, rule: `Tránh lỗi lặp lại: ${i.note} (${i.n} lần)`, evidence_count: i.n, source: "gpt_review", applies_to: "all" });
  return rules.slice(0, 20);
}

/** Đề xuất Playbook phiên bản mới (status proposal). Không có quy tắc đủ bằng chứng → không tạo. */
export async function proposePlaybook(c: PoolClient, orgId: string): Promise<{ version: number | null; rules: PlaybookRule[]; reason?: string }> {
  const s = await learningSummary(c);
  const rules = deriveRules(s);
  if (!rules.length) return { version: null, rules, reason: `Chưa đủ bằng chứng (mỗi quy tắc cần ≥ ${MIN_EVIDENCE} ảnh/lần lặp)` };
  const v = Number((await c.query("select coalesce(max(version),0) + 1 v from kmc.creative_playbook")).rows[0].v);
  const active = (await c.query("select summary from kmc.creative_playbook where status = 'active'")).rows[0];
  await c.query("insert into kmc.creative_playbook (org_id, version, rules, summary, metrics_before) values ($1,$2,$3,$4,$5)",
    [orgId, v, JSON.stringify(rules), `${rules.length} quy tắc từ ${Object.entries(s.sources).map(([k, n]) => `${k}: ${n}`).join(", ") || "phản hồi"}`, JSON.stringify({ templates: s.templates.slice(0, 15), previous: active?.summary ?? null })]);
  return { version: v, rules };
}

/** Người duyệt Playbook (A13/A14 không duyệt được — ràng buộc DB). Bản active cũ → retired. */
export async function decidePlaybook(c: PoolClient, version: number, approve: boolean, actor: string) {
  if (actor.startsWith("agent:")) throw new AppError("FORBIDDEN", "AI không được duyệt Playbook");
  const p = (await c.query("select status from kmc.creative_playbook where version = $1", [version])).rows[0];
  if (!p || p.status !== "proposal") throw new AppError("PLAYBOOK_STATE", "Chỉ duyệt được bản đề xuất");
  if (approve) {
    await c.query("update kmc.creative_playbook set status = 'retired' where status = 'active'");
    await c.query("update kmc.creative_playbook set status = 'active', approved_by = $2, approved_at = now() where version = $1", [version, actor]);
  } else await c.query("update kmc.creative_playbook set status = 'rejected' where version = $1", [version]);
}

/** KPI sáng tạo (§XIV): số liệu thật; thiếu dữ liệu → null (hiển thị "chưa xác định"). */
export async function creativeKpis(c: PoolClient) {
  const r = (await c.query(
    `select count(*) filter (where source = 'creative')::int created,
            count(*) filter (where source = 'creative' and review_status = 'approved')::int approved,
            count(*) filter (where source = 'creative' and review_status in ('pending_gpt_review'))::int pending,
            count(*) filter (where source = 'creative' and review_status = 'human_review_required')::int human,
            round(avg(gpt_score) filter (where gpt_score is not null))::int avg_gpt,
            count(*) filter (where kind = 'image' and approved and status <> 'archived')::int library_approved,
            count(*) filter (where kind = 'image')::int library_total
       from kmc.media_assets`)).rows[0];
  const first = (await c.query(
    `select count(*)::int n, count(*) filter (where decision = 'APPROVED')::int ok from (select distinct on (doc_id) doc_id, decision from kmc.creative_reviews where reviewer = 'openai' order by doc_id, created_at) x`)).rows[0];
  const cost = (await c.query("select coalesce(sum(cost_vnd),0)::numeric v from kmc.llm_calls where agent_id in ('A13','A14') and created_at > date_trunc('month', now())")).rows[0].v;
  return { ...r, first_pass_rate: first.n ? Math.round((first.ok / first.n) * 100) : null, gpt_reviewed_docs: first.n, cost_month_vnd: Number(cost), qualified_leads_from_creative: null as number | null };
}
