import type { PoolClient } from "pg";
import { AppError } from "@/lib/util";
import { runQaRules, type ApprovedClaim, type Finding } from "./qa/rules";

export interface VersionInput {
  title: string;
  body: string;
  meta: Record<string, unknown>;
  claim_ids: string[];
  asset_refs?: string[];
}

export async function createContentItem(
  c: PoolClient,
  orgId: string,
  a: { channel: string; keyword?: string | null; target_url?: string | null; title: string; task_id?: string | null; campaign_id?: string | null; created_by: string; content_type?: string },
) {
  const r = await c.query(
    `insert into kmc.content_items (org_id, channel, keyword, target_url, title, task_id, campaign_id, created_by, content_type)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
    [orgId, a.channel, a.keyword ?? null, a.target_url ?? null, a.title, a.task_id ?? null, a.campaign_id ?? null, a.created_by, a.content_type ?? "seo_article"],
  );
  return r.rows[0];
}

/** Every edit = new immutable version with a DB-computed hash; older approvals are superseded by trigger. */
export async function addVersion(c: PoolClient, orgId: string, itemId: string, v: VersionInput, createdBy: string) {
  const cur = await c.query("select current_version from kmc.content_items where id = $1 for update", [itemId]);
  if (!cur.rowCount) throw new AppError("NOT_FOUND", "Không tìm thấy nội dung", 404);
  const next = Number(cur.rows[0].current_version) + 1;
  const r = await c.query(
    `insert into kmc.content_versions (org_id, content_item_id, version, title, body, meta, claim_ids, asset_refs, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
    [orgId, itemId, next, v.title, v.body, JSON.stringify(v.meta ?? {}), v.claim_ids ?? [], v.asset_refs ?? [], createdBy],
  );
  await c.query("update kmc.content_items set title = $2 where id = $1", [itemId, v.title]);
  return r.rows[0];
}

export async function latestVersion(c: PoolClient, itemId: string) {
  return (await c.query("select * from kmc.content_versions where content_item_id = $1 order by version desc limit 1", [itemId])).rows[0] ?? null;
}

export async function loadClaims(c: PoolClient): Promise<ApprovedClaim[]> {
  const r = await c.query(
    `select cl.id, cl.code, cl.claim_type, cl.statement, cl.standard_ref, cl.status, cl.valid_until::text, p.sku as product_sku
       from kmc.claims cl left join kmc.products p on p.id = cl.product_id`,
  );
  return r.rows;
}

export async function knownUrls(c: PoolClient): Promise<string[]> {
  const inv = await c.query("select value from kmc.org_settings where key = 'site_inventory'");
  const urls: string[] = inv.rows[0]?.value?.urls ?? [];
  const ev = await c.query("select distinct url_or_doc_ref from kmc.evidence_sources where source_type = 'web' and not is_inference");
  return [...urls, ...ev.rows.map((r) => r.url_or_doc_ref)];
}

/** Run deterministic QA on a version; stores an immutable qa_check bound to the version hash. */
export async function runContentQa(c: PoolClient, orgId: string, versionId: string, actor: string, extraFindings: Finding[] = [], mode: "rules" | "rules+ai" | "rules+mock" = "rules") {
  const v = (await c.query("select v.*, i.target_url, i.id as item_id from kmc.content_versions v join kmc.content_items i on i.id = v.content_item_id where v.id = $1", [versionId])).rows[0];
  if (!v) throw new AppError("NOT_FOUND", "Không tìm thấy phiên bản", 404);
  const others = await c.query(
    `select distinct on (content_item_id) content_item_id, body from kmc.content_versions where content_item_id <> $1 order by content_item_id, version desc limit 200`,
    [v.item_id],
  );
  const inv = await c.query("select value from kmc.org_settings where key = 'site_inventory'");
  const res = runQaRules({
    title: v.title,
    body: v.body,
    meta: { ...(v.meta ?? {}), target_url: v.target_url },
    claim_ids: v.claim_ids ?? [],
    claims: await loadClaims(c),
    knownUrls: await knownUrls(c),
    allowedHosts: inv.rows[0]?.value?.hosts ?? ["kavix.vn"],
    otherBodies: others.rows.map((o) => ({ ref: `content ${o.content_item_id}`, body: o.body })),
  });
  const findings = [...res.findings, ...extraFindings];
  const verdict = findings.some((x) => x.severity === "fail") ? "fail" : "pass";
  const q = await c.query(
    `insert into kmc.qa_checks (org_id, artifact_type, artifact_ref, hash, rule_version, verdict, findings, mode, created_by)
     values ($1,'content_version',$2,$3,$4,$5,$6,$7,$8) returning *`,
    [orgId, versionId, v.hash, res.rule_version, verdict, JSON.stringify(findings), mode, actor],
  );
  const latest = await latestVersion(c, v.item_id);
  if (latest?.id === versionId) {
    await c.query("update kmc.content_items set status = $2 where id = $1 and status in ('draft','qa_pass','qa_fail','blocked')", [v.item_id, verdict === "pass" ? "qa_pass" : "qa_fail"]);
  }
  return q.rows[0];
}

export function renderMarkdownToHtml(md: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const inline = (s: string) =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, t, u) => `<a href="${u.replace(/"/g, "%22")}">${t}</a>`);
  const out: string[] = [];
  let list = false;
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    const li = line.match(/^[-*]\s+(.*)$/);
    if (!li && list) { out.push("</ul>"); list = false; }
    if (h) out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    else if (li) { if (!list) { out.push("<ul>"); list = true; } out.push(`<li>${inline(li[1])}</li>`); }
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push("</ul>");
  return out.join("\n");
}
