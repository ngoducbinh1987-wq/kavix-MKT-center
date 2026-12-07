import type { PoolClient } from "pg";
import { normalizeCompany, nameSimilarity, type RawCompany } from "./normalize";
import { scoreCompany, type ScoreTargets } from "./score";

export interface ImportStats {
  received: number;
  created: number;
  merged_exact: number;       // same tax code / domain / business phone => evidence appended to existing record
  sent_to_review: number;     // ambiguous name match => dedupe_reviews
  rejected: { row: number; name: string; problems: string[] }[];
  company_ids: string[];
}

export async function getScoreTargets(c: PoolClient): Promise<ScoreTargets> {
  const r = await c.query("select value from kmc.org_settings where key = 'dealer_targets'");
  const v = r.rows[0]?.value ?? {};
  return { primary: v.primary ?? [], secondary: v.secondary ?? [] };
}

export async function rescoreCompany(c: PoolClient, companyId: string, targets: ScoreTargets) {
  const co = (await c.query("select * from kmc.companies where id = $1", [companyId])).rows[0];
  const ev = (await c.query("select fact from kmc.company_evidence where company_id = $1", [companyId])).rows.map((r) => r.fact as string);
  const s = scoreCompany(co, ev, targets);
  // Cờ kiểm chứng từ A07 (tên không khớp nguồn, MST sai…) giữ nguyên cho tới khi người xác minh (verified_at).
  const flags: string[] = co.verified_at ? [] : (co.score_breakdown?.flags ?? []);
  await c.query("update kmc.companies set fit_score = $2, tier = $3, score_breakdown = $4, needs_verification = $5 where id = $1", [
    companyId, s.score, s.tier, JSON.stringify({ parts: s.parts, missing: s.missing, rule_version: s.rule_version, ...(flags.length ? { flags } : {}) }), s.needs_verification || flags.length > 0,
  ]);
  return s;
}

/** Import prospects (CSV from Sales or a permitted public source). Rows without a valid source URL are rejected.
 *  No outreach is ever triggered here. */
export async function importCompanies(c: PoolClient, orgId: string, rows: RawCompany[], actor: string): Promise<ImportStats> {
  const stats: ImportStats = { received: rows.length, created: 0, merged_exact: 0, sent_to_review: 0, rejected: [], company_ids: [] };
  const targets = await getScoreTargets(c);
  for (let i = 0; i < rows.length; i++) {
    const n = normalizeCompany(rows[i]);
    const fatal = n.problems.filter((p) => p.startsWith("Thiếu"));
    if (fatal.length) {
      stats.rejected.push({ row: i + 1, name: n.legal_name || "(trống)", problems: n.problems });
      continue;
    }
    const fact = n.description ? n.description.slice(0, 500) : `Doanh nghiệp "${n.legal_name}" có hồ sơ tại nguồn ${n.source_name ?? n.source_url}`;

    // exact keys first
    const exact = await c.query(
      `select id, case when $1::text is not null and tax_code = $1 then 'tax_code'
                       when $2::text is not null and domain = $2 then 'domain'
                       when $3::text is not null and business_phone = $3 then 'business_phone'
                       else 'name_province' end as key
         from kmc.companies
        where status <> 'merged' and (($1::text is not null and tax_code = $1) or ($2::text is not null and domain = $2) or ($3::text is not null and business_phone = $3)
              -- V2.1: cùng nguyên tên (cả loại hình TNHH/CP) + cùng tỉnh = cùng doanh nghiệp (A07 tìm lại hằng ngày không tạo bản ghi trùng).
              -- Khác loại hình (TNHH vs CP) vẫn đưa vào xét trùng như cũ.
              or ($5::text is not null and normalized_name = $4 and province = $5 and lower(regexp_replace(legal_name, '\\s+', ' ', 'g')) = lower(regexp_replace($6, '\\s+', ' ', 'g'))))
        order by created_at limit 1`,
      [n.tax_code, n.domain, n.business_phone, n.normalized_name, n.province, n.legal_name],
    );
    let companyId: string;
    if (exact.rowCount) {
      companyId = exact.rows[0].id;
      // fill empty fields only; never overwrite verified data
      await c.query(
        `update kmc.companies set tax_code = coalesce(tax_code, $2), domain = coalesce(domain, $3), business_phone = coalesce(business_phone, $4),
           address = coalesce(address, $5), province = coalesce(province, $6), category = coalesce(category, $7), description = coalesce(description, $8)
         where id = $1`,
        [companyId, n.tax_code, n.domain, n.business_phone, n.address, n.province, n.category, n.description],
      );
      stats.merged_exact++;
    } else {
      const ins = await c.query(
        `insert into kmc.companies (org_id, legal_name, normalized_name, tax_code, domain, business_phone, address, province, category, description, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
        [orgId, n.legal_name, n.normalized_name, n.tax_code, n.domain, n.business_phone, n.address, n.province, n.category, n.description, actor],
      );
      companyId = ins.rows[0].id;
      stats.created++;
      // ambiguous: similar normalized name in the same province (or province unknown) without a shared key
      const cands = await c.query(
        `select id, normalized_name from kmc.companies where id <> $1 and status <> 'merged' and (province is not distinct from $2 or province is null or $2::text is null)
           and left(normalized_name, 2) = left($3, 2)`,
        [companyId, n.province, n.normalized_name],
      );
      for (const cand of cands.rows) {
        const sim = nameSimilarity(n.normalized_name, cand.normalized_name);
        if (sim >= 0.85) {
          await c.query(
            `insert into kmc.dedupe_reviews (org_id, company_id, candidate_id, match_reason, similarity) values ($1,$2,$3,$4,$5) on conflict do nothing`,
            [orgId, companyId, cand.id, `Tên gần giống (${Math.round(sim * 100)}%) cùng khu vực, không trùng mã DN/domain/điện thoại`, sim.toFixed(3)],
          );
          await c.query("update kmc.companies set status = 'in_review' where id in ($1, $2) and status = 'new'", [companyId, cand.id]);
          stats.sent_to_review++;
        }
      }
    }
    await c.query(
      `insert into kmc.company_evidence (org_id, company_id, source_url, source_name, captured_at, fact, created_by) values ($1,$2,$3,$4,$5,$6,$7)`,
      [orgId, companyId, n.source_url, n.source_name, n.captured_at, fact, actor],
    );
    await rescoreCompany(c, companyId, targets);
    if (!stats.company_ids.includes(companyId)) stats.company_ids.push(companyId);
  }
  return stats;
}

/** Merge B into A: evidence moves to A, B becomes 'merged' (kept for history, never deleted). */
export async function mergeCompanies(c: PoolClient, keepId: string, mergeId: string, userId: string) {
  await c.query("update kmc.company_evidence set company_id = $1 where company_id = $2", [keepId, mergeId]);
  await c.query("update kmc.leads set company_id = $1 where company_id = $2", [keepId, mergeId]);
  // mark merged first so the unique tax-code index (excludes merged rows) allows copying keys to the kept record
  await c.query("update kmc.companies set status = 'merged', merged_into = $1 where id = $2", [keepId, mergeId]);
  await c.query(
    `update kmc.companies k set tax_code = coalesce(k.tax_code, m.tax_code), domain = coalesce(k.domain, m.domain),
        business_phone = coalesce(k.business_phone, m.business_phone), address = coalesce(k.address, m.address), province = coalesce(k.province, m.province)
       from kmc.companies m where k.id = $1 and m.id = $2`,
    [keepId, mergeId],
  );
  await c.query("update kmc.companies set status = case when status = 'in_review' then 'new' else status end where id = $1", [keepId]);
  await c.query("update kmc.dedupe_reviews set status = 'merged', decided_by = $3, decided_at = now() where (company_id = $1 and candidate_id = $2) or (company_id = $2 and candidate_id = $1)", [keepId, mergeId, userId]);
}

/** Minimal RFC4180 CSV parser (quotes, commas, newlines in quotes). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let cur: string[] = [];
  let f = "";
  let q = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { f += '"'; i++; }
      else if (ch === '"') q = false;
      else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { cur.push(f); f = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      cur.push(f); f = "";
      if (cur.some((x) => x.trim() !== "")) rows.push(cur);
      cur = [];
    } else f += ch;
  }
  cur.push(f);
  if (cur.some((x) => x.trim() !== "")) rows.push(cur);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])));
}

export function toCsv(rows: Record<string, unknown>[], columns: string[]): string {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    // neutralise spreadsheet formula injection
    const safe = /^[=+\-@]/.test(s) ? "'" + s : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return "﻿" + [columns.join(","), ...rows.map((r) => columns.map((c) => esc(r[c])).join(","))].join("\r\n") + "\r\n";
}
