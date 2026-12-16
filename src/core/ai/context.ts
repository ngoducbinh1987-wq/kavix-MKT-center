import type { PoolClient } from "pg";
import { stripAccents } from "@/lib/util";

/** Context minimisation helpers: agents receive only the relevant slice of data, never whole documents or history. */

/** Rough token estimate for Vietnamese/English mixed text (conservative: ~2.5 chars per token). */
export const estimateTokens = (s: string) => Math.ceil(s.length / 2.5);

const STOP = new Set(["va", "cua", "cho", "cac", "nhung", "la", "voi", "trong", "the", "and", "of", "to", "a", "an", "in", "for", "co", "duoc", "mot", "nay", "khi"]);
export function terms(q: string): string[] {
  return [...new Set(stripAccents(q).split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w)))];
}

/** Two keywords that would produce near-identical articles: ≥60% of the shorter one's words appear in the other. */
export function similarTopic(a: string, b: string): boolean {
  const A = terms(a), B = new Set(terms(b));
  const n = Math.min(A.length, B.size);
  return n >= 2 && A.filter((t) => B.has(t)).length / n >= 0.6;
}

/** Keep only the paragraphs most related to the query (term overlap), in original order, within maxChars. */
export function relevantChunks(text: string, query: string, maxChars = 4000, chunkChars = 600): string {
  if (text.length <= maxChars) return text;
  const q = terms(query);
  const paras = text.split(/\n+/).flatMap((p) => (p.length <= chunkChars ? [p] : p.match(new RegExp(`[\\s\\S]{1,${chunkChars}}`, "g")) ?? []));
  const scored = paras.map((p, i) => {
    const t = new Set(terms(p));
    let s = 0;
    for (const w of q) if (t.has(w)) s++;
    return { i, p, s: s + (i === 0 ? 0.5 : 0) }; // keep a little bias for the first paragraph (title/lead)
  });
  const keep = new Set<number>();
  let used = 0;
  for (const x of [...scored].sort((a, b) => b.s - a.s)) {
    if (x.s <= 0 && keep.size > 0) break;
    if (used + x.p.length > maxChars) continue;
    keep.add(x.i);
    used += x.p.length + 1;
  }
  return scored.filter((x) => keep.has(x.i)).map((x) => x.p).join("\n");
}

export interface KnowledgeChunk {
  doc_id: string;
  title: string;
  source_ref: string;
  text: string;
}

/** RAG over APPROVED, in-force knowledge only. Postgres full-text first; falls back to term overlap. */
/** Mảng tri thức theo loại việc (KMC 2.0 Shared Intelligence): mỗi việc chỉ nhận đúng phần cần, tài liệu đã xác minh xếp trước. */
export const TASK_DOMAINS: Record<string, string[]> = {
  content: ["product", "technical", "market", "policy", "customer", "brand"],
  qa: ["product", "technical", "policy"],
  technical: ["technical", "product"],
  sales: ["sales", "customer", "product", "competitor"],
  market: ["market", "competitor", "customer", "campaign"],
  strategy: ["market", "competitor", "campaign", "decision", "sales", "lesson"],
  /** V4.2 Sales AI / chăm sóc CRM: KHÔNG có đối thủ (chỉ người trong pricing_access), không giá. */
  sales_safe: ["technical", "product", "policy", "market"],
};

export async function retrieveKnowledge(c: PoolClient, query: string, sku: string | null, k = 3, maxCharsEach = 900, task: keyof typeof TASK_DOMAINS | null = null): Promise<KnowledgeChunk[]> {
  const domains = task ? TASK_DOMAINS[task] : null;
  const base = `from kmc.knowledge_docs d where d.status = 'approved' and (d.effective_to is null or d.effective_to >= current_date)
    and (d.effective_from is null or d.effective_from <= current_date) and ($2::text is null or d.sku is null or d.sku = $2)
    and ($4::text[] is null or d.domain = any($4))`;
  let rows = (await c.query(
    `select d.id, d.title, d.source_ref, d.body_text, d.verification, ts_rank(d.search, websearch_to_tsquery('simple', $1)) r ${base}
       and d.search @@ websearch_to_tsquery('simple', $1) order by (d.verification = 'verified') desc, r desc limit $3`, [query, sku, k, domains])).rows;
  if (!rows.length) rows = (await c.query(`select d.id, d.title, d.source_ref, d.body_text, d.verification ${base} and $1::text is not null and $3::int > 0 order by d.approved_at desc nulls last limit 20`, [query, sku, k, domains])).rows
    .map((r) => ({ ...r, s: terms(r.title + " " + r.body_text).filter((t) => terms(query).includes(t)).length + (r.verification === "verified" ? 0.5 : 0) }))
    .filter((r) => r.s >= 1).sort((a, b) => b.s - a.s).slice(0, k);
  return rows.map((r) => ({ doc_id: r.id, title: r.verification === "verified" ? r.title : `${r.title} (chưa xác minh)`, source_ref: r.source_ref, text: relevantChunks(r.body_text, query, maxCharsEach) }));
}
