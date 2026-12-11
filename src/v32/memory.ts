/* KMC V3.2 — bộ nhớ điều hành A01 (bảng kmc.exec_memory).
   Ghi: quyết định CEO, nguyên tắc, chiến lược, kết quả thật, sai lầm, bài học, phản hồi, kiến thức đã xác minh.
   Đọc: các mục đang áp dụng liên quan tới yêu cầu (khớp từ khóa, không vector) + quyết định/nguyên tắc gần nhất (luôn kèm).
   Bài học do A01 tự rút ra vào trạng thái 'candidate'; chỉ thành 'active' khi có ≥ 2 bằng chứng hoặc CEO xác nhận. */
import type { PoolClient } from "pg";
import { sha256, stripAccents } from "@/lib/util";
import { terms } from "@/core/ai/context";

export type MemKind = "decision" | "principle" | "strategy" | "outcome" | "mistake" | "lesson" | "feedback" | "knowledge";
export type MemSource = "ceo" | "a01" | "sales" | "customer" | "system" | "web";
export interface MemItem { id: string; kind: MemKind; text: string; source: MemSource; source_ref: string | null; status: string; created_at: Date; outcome: string | null; outcome_status: string; confidence: number }

const norm = (t: string) => stripAccents(t).replace(/[^a-z0-9]+/g, " ").trim();

export async function remember(c: PoolClient, orgId: string, m: {
  kind: MemKind; text: string; source: MemSource; by: string; sourceRef?: string | null; evidence?: unknown[]; confidence?: number;
  status?: "candidate" | "active"; taskId?: string | null; reviewInDays?: number | null;
}): Promise<{ id: string; fresh: boolean }> {
  const text = m.text.replace(/\s+/g, " ").trim().slice(0, 2000);
  // Bài học A01 tự rút ra chưa kiểm chứng → candidate; chỉ đạo/quyết định của CEO → active ngay.
  const status = m.status ?? (m.kind === "lesson" && m.source === "a01" ? "candidate" : "active");
  const r = await c.query(
    `insert into kmc.exec_memory (org_id, kind, text, source, source_ref, evidence, confidence, status, task_id, review_at, outcome_status, hash, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9, case when $10::int is null then null else now() + make_interval(days => $10::int) end,
             case when $2 in ('decision','strategy') then 'pending' else 'n/a' end, $11, $12)
     on conflict (org_id, hash) do update set evidence = kmc.exec_memory.evidence || excluded.evidence, updated_at = now(),
       status = case when kmc.exec_memory.status = 'candidate' and jsonb_array_length(kmc.exec_memory.evidence || excluded.evidence) >= 2 then 'active' else kmc.exec_memory.status end
     returning id, (xmax = 0) fresh`,
    [orgId, m.kind, text, m.source, m.sourceRef ?? null, JSON.stringify(m.evidence ?? []), m.confidence ?? (m.source === "ceo" ? 1 : 0.7), status, m.taskId ?? null,
      m.reviewInDays ?? null, sha256(`${m.kind}|${norm(text)}`), m.by]);
  return { id: r.rows[0].id, fresh: r.rows[0].fresh };
}

/** Mục liên quan tới yêu cầu + mọi quyết định/nguyên tắc còn hiệu lực gần nhất (CEO đã chốt thì A01 phải nhớ). */
export async function recall(c: PoolClient, query: string, limit = 18): Promise<MemItem[]> {
  const core = (await c.query(
    `select id, kind, text, source, source_ref, status, created_at, outcome, outcome_status, confidence::float from kmc.exec_memory
      where status = 'active' and kind in ('decision','principle','strategy') order by created_at desc limit 12`)).rows as MemItem[];
  const t = terms(query).slice(0, 12);
  const rel = t.length ? (await c.query(
    `select id, kind, text, source, source_ref, status, created_at, outcome, outcome_status, confidence::float from kmc.exec_memory
      where status <> 'retired' and kind not in ('decision','principle','strategy') order by created_at desc limit 200`)).rows as MemItem[] : [];
  const seen = new Set<string>();
  const strong = t.filter((w) => w.length >= 3);
  const need = strong.length <= 2 ? 1 : 2;
  const hits = (x: MemItem) => strong.filter((w) => ` ${norm(x.text)} `.includes(` ${w}`)).length;
  const related = rel.map((r) => ({ r, n: hits(r) })).filter((x) => x.n >= need).sort((a, b) => b.n - a.n).map((x) => x.r);
  return [...core, ...related].filter((x) => !seen.has(x.id) && seen.add(x.id)).slice(0, limit);
}

/** Quyết định/chiến lược đến hạn đánh giá lại kết quả (A01 tự xem lại hằng tuần). */
export async function dueForReview(c: PoolClient, now = new Date()): Promise<MemItem[]> {
  return (await c.query(
    `select id, kind, text, source, source_ref, status, created_at, outcome, outcome_status, confidence::float from kmc.exec_memory
      where outcome_status = 'pending' and review_at is not null and review_at <= $1 and status = 'active' order by review_at limit 10`, [now])).rows as MemItem[];
}

export async function recordOutcome(c: PoolClient, id: string, outcome: string, status: "good" | "bad" | "mixed" | "unknown") {
  await c.query("update kmc.exec_memory set outcome = $2, outcome_status = $3, updated_at = now() where id = $1", [id, outcome.slice(0, 1500), status]);
}

export const memLine = (m: Pick<MemItem, "kind" | "text" | "source" | "created_at" | "outcome" | "outcome_status" | "status">) =>
  `[${m.kind}${m.status === "candidate" ? ", chưa kiểm chứng" : ""} · ${m.source} · ${new Date(m.created_at).toISOString().slice(0, 10)}] ${m.text}${m.outcome ? ` → kết quả: ${m.outcome} (${m.outcome_status})` : ""}`;
