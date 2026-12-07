/* KMC V3 — bộ nhớ dùng chung: một nhân sự nghiên cứu, nhân sự khác dùng lại thay vì trả tiền tìm lại.
   Chỉ giữ dữ kiện có URL nguồn, ngày lấy, hạn dùng. Dữ kiện "rejected" không bao giờ được đưa ra dùng. */
import type { PoolClient } from "pg";
import { sha256, stripAccents } from "@/lib/util";
import { similarTopic, terms } from "@/core/ai/context";
import { normUrl } from "@/core/expert";

export interface Finding { fact: string; source_url: string; source_title?: string | null }
export const normTopic = (t: string) => stripAccents(t).replace(/[^a-z0-9]+/g, " ").trim().slice(0, 200);

export async function remember(c: PoolClient, orgId: string, topic: string, items: Finding[], by: string, taskId: string | null, ttlDays = 90): Promise<number> {
  let n = 0;
  for (const x of items) {
    const fact = x.fact.replace(/\s+/g, " ").trim().slice(0, 1200);
    if (fact.length < 8 || !/^https?:\/\//.test(x.source_url)) continue;
    const r = await c.query(
      `insert into kmc.shared_findings (org_id, topic, topic_norm, fact, source_url, source_title, captured_at, expires_at, found_by, task_id, hash)
       values ($1,$2,$3,$4,$5,$6, now(), now() + make_interval(days => $7), $8, $9, $10)
       on conflict (org_id, hash) do update set captured_at = now(), expires_at = excluded.expires_at, updated_at = now() returning (xmax = 0) fresh`,
      [orgId, topic.slice(0, 200), normTopic(topic), fact, x.source_url, x.source_title ?? null, ttlDays, by, taskId, sha256(`${normUrl(x.source_url)}|${normTopic(fact)}`)]);
    if (r.rows[0]?.fresh) n++;
  }
  return n;
}

/** Dữ kiện còn hạn về cùng chủ đề. Không gọi AI, không vector: khớp từ khóa chủ đề (đủ cho vài nghìn dòng). */
export async function recall(c: PoolClient, topic: string, limit = 40): Promise<(Finding & { id: string })[]> {
  const t = terms(topic);
  if (!t.length) return [];
  const rows = (await c.query(
    `select id, topic, fact, source_url, source_title from kmc.shared_findings where expires_at > now() and verification <> 'rejected' and topic_norm like any($1) order by (verification = 'verified') desc, captured_at desc limit 300`,
    [t.map((w) => `%${w}%`)])).rows as (Finding & { id: string; topic: string })[];
  return rows.filter((r) => similarTopic(r.topic, topic)).slice(0, limit);
}
export async function markUsed(c: PoolClient, ids: string[]) {
  if (ids.length) await c.query("update kmc.shared_findings set reuse_count = reuse_count + 1, last_used_at = now() where id = any($1)", [ids]);
}
