/* KMC V2.3 — Catalogue KAVIX 2026 v3 (phiên bản 11/2026) dạng dữ liệu + sổ mâu thuẫn với MES.
   Nguồn: catalog CEO gửi 06–07/12/2026 (storage:kavix-tai-lieu/tai-lieu-in/catalog-san-pham-kavix-2026-v3.pdf), chép nguyên văn bảng "Kích thước theo mã".
   Quy tắc CEO V2.3: "Xử lý các điểm mâu thuẫn giữa Catalogue và MES; không tự ý lựa chọn thông số chưa được xác nhận."
   → Code chỉ PHÁT HIỆN và GHI SỔ; giá trị nào đúng do Kỹ thuật/CEO chốt (kmc.spec_conflicts.decided_*). Khi còn mở, QA chặn bài nêu giá trị đó.
   CEO 13/12/2026: "nếu có vướng mắc sai lệch giữa MES, catalog thì tuân thủ theo MES. Các phần sai lệch tổng hợp gửi báo cáo cho tôi để chỉnh sửa lại catalog"
   → sai lệch thông số/mã tự chốt theo MES (decided_by = MES_FIRST_RULE); QA/Sales chặn giá trị catalogue sai, cho phép giá trị MES.
     Còn mở (chờ người): mã có trong catalogue nhưng MES không có spec, spec MES chưa phát hành (DRAFT). */
import type { PoolClient } from "pg";
import type { Finding } from "@/core/qa/rules";

export const CATALOG_REF = "Catalogue KAVIX 2026 v3 (11/2026)";
export const CONFLICT_RULE_VERSION = "spec-conflict-v1-2026-12-07";
export const MES_FIRST_RULE = "rule:mes-first (CEO 13/12/2026: sai lệch MES–catalog tuân thủ MES)";
/** Trường mà MES là nguồn chuẩn để tự chốt; các trường khác (thiếu spec MES, spec DRAFT) vẫn chờ người. */
export const MES_FIRST_FIELDS = ["ins_thickness_mm", "sheath_thickness_mm", "outer_mm", "rdc_max", "insulation", "ma_san_pham"];

export interface CatalogRow { code: string; line: "F120" | "HOMESAFE" | "CTRL"; size: string; section_mm2: number; ins: number; core: number; sheath: number; outer: number; outer_kind: "OD" | "W"; rdc: number; insulation: string; sheath_mat: string; conductor: string }

const F = (code: string, size: string, a: number, ins: number, core: number, sheath: number, od: number, rdc: number): CatalogRow =>
  ({ code, line: "F120", size, section_mm2: a, ins, core, sheath, outer: od, outer_kind: "OD", rdc, insulation: "Silicone", sheath_mat: "LSZH", conductor: "BC" });
const H = (code: string, size: string, a: number, ins: number, core: number, sheath: number, w: number, rdc: number): CatalogRow =>
  ({ code, line: "HOMESAFE", size, section_mm2: a, ins, core, sheath, outer: w, outer_kind: "W", rdc, insulation: "Silicone", sheath_mat: "FR-PVC hoặc LSZH", conductor: "BC" });
const C = (code: string, size: string, a: number, ins: number, core: number, sheath: number, od: number, rdc: number): CatalogRow =>
  ({ code, line: "CTRL", size, section_mm2: a, ins, core, sheath, outer: od, outer_kind: "OD", rdc, insulation: "PE", sheath_mat: "PE hoặc PVC", conductor: "TC" });

export const CATALOG_V3: CatalogRow[] = [
  F("F120-KV075S2LZ", "2 × 0,75 mm²", 0.75, 0.50, 2.07, 0.65, 5.55, 26.00),
  F("F120-KV10S2LZ", "2 × 1 mm²", 1, 0.55, 2.34, 0.75, 6.28, 19.50),
  F("F120-KV15S2LZ", "2 × 1,5 mm²", 1.5, 0.60, 2.72, 0.75, 7.04, 13.30),
  F("F120-KV20S2LZ", "2 × 2,5 mm²", 2.5, 0.70, 3.36, 0.90, 8.62, 7.98),
  H("HOME-KV075X2LZ", "2 × 0,75 mm²", 0.75, 0.50, 2.07, 0.80, 5.75, 26.00),
  H("HOME-KV10X2LZ", "2 × 1 mm²", 1, 0.60, 2.44, 0.90, 6.68, 19.50),
  H("HOME-KV15X2LZ", "2 × 1,5 mm²", 1.5, 0.70, 2.92, 0.90, 7.64, 13.30),
  H("HOME-KV25X2LZ", "2 × 2,5 mm²", 2.5, 0.80, 3.56, 1.00, 9.12, 7.98),
  H("HOME-KV40X2LZ", "2 × 4 mm²", 4, 0.80, 4.08, 1.10, 10.36, 4.95),
  H("HOME-KV60X2LZ", "2 × 6 mm²", 6, 0.80, 4.64, 1.20, 11.67, 3.30),
  C("CTRL-KVAWG22S2PE", "2 × AWG22", 0.33, 0.30, 1.28, 0.50, 4.76, 65.4),
  C("CTRL-KVAWG20S2PE", "2 × AWG20", 0.52, 0.35, 1.58, 0.50, 5.10, 39.3),
  C("CTRL-KVAWG18S2PE", "2 × AWG18", 0.82, 0.40, 1.91, 0.56, 6.06, 24.5),
  C("CTRL-KVAWG16S2PE", "2 × AWG16", 1.31, 0.40, 2.19, 0.60, 6.89, 15.7),
];

export interface MesRow { code: string; spec_status: string; spec_version: number; spec: Record<string, unknown>; results: Record<string, unknown> }
export interface Conflict { sku: string; field: string; catalog_value: string; mes_value: string; mes_ref: string; severity: "high" | "medium" | "low"; note: string }

const vn = (n: number, d = 2) => n.toFixed(d).replace(".", ",");
const num = (x: unknown) => (x === null || x === undefined || x === "" ? null : Number(x));

/** Mã MES tương ứng: cùng mã; nếu không có thì F120 theo tiết diện (KV20 ↔ KV25), CTRL theo cỡ AWG (S2PE ↔ S2PC). */
export function mesMatch(row: CatalogRow, mes: MesRow[]): MesRow | null {
  const same = mes.find((m) => m.code === row.code);
  if (same) return same;
  if (row.line === "F120") return mes.find((m) => m.code === row.code.replace(/KV\d+S2LZ$/, `KV${String(row.section_mm2).replace(".", "")}S2LZ`)) ?? null;
  if (row.line === "CTRL") return mes.find((m) => m.code === row.code.replace(/S2PE$/, "S2PC")) ?? null;
  return null;
}

/** So sánh từng mã catalogue với MES — thuần code, kiểm thử được. Không có trong MES → ghi 1 mâu thuẫn "không có trong MES". */
export function detectConflicts(mes: MesRow[]): Conflict[] {
  const out: Conflict[] = [];
  for (const r of CATALOG_V3) {
    const m = mesMatch(r, mes);
    if (!m) { out.push({ sku: r.code, field: "co_trong_mes", catalog_value: "Có trong catalogue", mes_value: "Không có spec MES", mes_ref: "MES (không có mã)", severity: "medium", note: "Mã có trong catalogue nhưng MES chưa có spec" }); continue; }
    const ref = `MES ${m.code} spec v${m.spec_version} (${m.spec_status})`;
    if (m.code !== r.code) out.push({ sku: r.code, field: "ma_san_pham", catalog_value: r.code, mes_value: m.code, mes_ref: ref, severity: "medium", note: `Cùng ${r.size} nhưng mã khác nhau` });
    const cmp = (field: string, label: string, a: number, b: number | null, tol: number, sev: Conflict["severity"]) => {
      if (b === null || isNaN(b)) return;
      if (Math.abs(a - b) > tol) out.push({ sku: r.code, field, catalog_value: vn(a, field === "rdc_max" && r.line === "CTRL" ? 1 : 2), mes_value: String(b).replace(".", ","), mes_ref: ref, severity: sev, note: label });
    };
    cmp("ins_thickness_mm", "Chiều dày cách điện (mm)", r.ins, num(m.spec.ins_thickness_mm), 0.011, "high");
    cmp("sheath_thickness_mm", "Chiều dày vỏ (mm)", r.sheath, num(m.spec.sheath_thickness_mm), 0.011, "high");
    cmp("outer_mm", r.outer_kind === "W" ? "Chiều rộng ngoài W (mm) — catalogue tiết diện oval" : "Đường kính ngoài (mm)", r.outer, num(m.results.od_mm), 0.006, "high");
    cmp("rdc_max", "Điện trở DC max 20 °C (Ω/km)", r.rdc, num(m.results.rdc_limit), 0.051, "high");
    const ins = String(m.spec.insulation ?? "");
    if (r.line !== "CTRL" && ins && !/^(SIL|silicone)/i.test(ins)) out.push({ sku: r.code, field: "insulation", catalog_value: r.insulation, mes_value: ins, mes_ref: ref, severity: "high", note: "Vật liệu cách điện" });
    if (r.line === "CTRL" && ins && !/PE/i.test(ins)) out.push({ sku: r.code, field: "insulation", catalog_value: r.insulation, mes_value: ins, mes_ref: ref, severity: "high", note: "Vật liệu cách điện" });
    if (m.spec_status !== "RELEASED") out.push({ sku: r.code, field: "mes_status", catalog_value: "Đã in catalogue", mes_value: m.spec_status, mes_ref: ref, severity: "low", note: "Spec MES chưa phát hành" });
  }
  return out;
}

export async function syncSpecConflicts(c: PoolClient, orgId: string): Promise<{ found: number; new: number; open: number }> {
  const mes = (await c.query("select code, spec_status, spec_version, spec, results from kmc.mes_products")).rows as MesRow[];
  if (!mes.length) return { found: 0, new: 0, open: 0 };
  const cs = detectConflicts(mes);
  let created = 0;
  for (const x of cs) {
    const r = await c.query(
      `insert into kmc.spec_conflicts (org_id, sku, field, catalog_value, mes_value, catalog_ref, mes_ref, severity, note, rule_version,
                                       status, decided_value, decided_source, decided_by, decided_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
               case when $11 then 'resolved' else 'open' end, case when $11 then $5 end, case when $11 then 'mes' end, case when $11 then $12 end, case when $11 then now() end)
       on conflict (org_id, sku, field) do update set last_seen_at = now(), catalog_value = excluded.catalog_value, mes_value = excluded.mes_value, mes_ref = excluded.mes_ref,
         decided_value = case when kmc.spec_conflicts.decided_by = $12 then excluded.mes_value else kmc.spec_conflicts.decided_value end
       returning (xmax = 0) as inserted`,
      [orgId, x.sku, x.field, x.catalog_value, x.mes_value, CATALOG_REF, x.mes_ref, x.severity, x.note, CONFLICT_RULE_VERSION, MES_FIRST_FIELDS.includes(x.field), MES_FIRST_RULE]);
    if (r.rows[0]?.inserted) created++;
  }
  const open = Number((await c.query("select count(*) n from kmc.spec_conflicts where status = 'open'")).rows[0].n);
  return { found: cs.length, new: created, open };
}

export interface OpenConflict { sku: string; field: string; catalog_value: string | null; mes_value: string | null; decided_source?: string | null }
/** Sai lệch thông số cần kiểm khi viết bài/tin: còn mở (chặn cả hai giá trị) hoặc đã chốt theo MES (chỉ chặn giá trị catalogue sai). */
export async function openConflicts(c: PoolClient): Promise<OpenConflict[]> {
  return (await c.query(`select sku, field, catalog_value, mes_value, decided_source from kmc.spec_conflicts
    where (status = 'open' or decided_source = 'mes') and field in ('ins_thickness_mm','sheath_thickness_mm','outer_mm','rdc_max')`)).rows;
}

/** R9: bài nhắc mã/cỡ của dòng có mâu thuẫn và nêu đúng một trong hai giá trị đang mâu thuẫn (kèm đơn vị) → chặn, chờ Kỹ thuật chốt. */
export function conflictFindings(text: string, conflicts: OpenConflict[]): Finding[] {
  const f: Finding[] = [];
  const t = text.replace(/\u00a0/g, " ");
  for (const x of conflicts) {
    const row = CATALOG_V3.find((r) => r.code === x.sku);
    if (!row) continue;
    const short = x.sku.replace(/^(F120|HOME|CTRL)-/, "");
    const mentioned = t.includes(x.sku) || t.includes(short) || (new RegExp(row.line, "i").test(t) && t.includes(row.size.replace(" mm²", "")));
    if (!mentioned) continue;
    const unit = x.field === "rdc_max" ? "\\s*(Ω|ohm)" : "\\s*mm";
    const mesFirst = x.decided_source === "mes";
    for (const v of (mesFirst ? [x.catalog_value] : [x.catalog_value, x.mes_value]).filter(Boolean) as string[]) {
      const trimmed = v.includes(",") ? v.replace(/0+$/, "").replace(/,$/, "") : v;
      const alt = [...new Set([v, trimmed, v.replace(",", "."), trimmed.replace(",", ".")])].map((s) => s.replace(/[.]/g, "\\.")).join("|");
      const hit = new RegExp(`(?<![\\d,.])(${alt})${unit}`).exec(t);
      if (hit) {
        // 14/12/2026: kèm đoạn trích (dòng chứa giá trị) để A04 sửa đúng chỗ; câu báo cũ "chưa được nêu trong bài" dễ hiểu nhầm là bài không có giá trị đó.
        const start = t.lastIndexOf("\n", hit.index) + 1, end = t.indexOf("\n", hit.index);
        const line = t.slice(start, end < 0 ? undefined : end).trim();
        const excerpt = line.length <= 300 ? line : t.slice(Math.max(0, hit.index - 120), hit.index + 120).trim();
        f.push({ rule: "R9_SPEC_CONFLICT", severity: "fail", excerpt, message: mesFirst
          ? `${x.sku}: ${v} (${x.field}) là giá trị catalogue sai — dùng giá trị MES ${x.mes_value} (CEO 13/12: tuân thủ MES)`
          : `${x.sku}: bài đang nêu ${v} (${x.field}), giá trị này còn mâu thuẫn giữa Catalogue và MES — bỏ giá trị này khỏi bài cho tới khi Kỹ thuật/CEO chốt` });
        break;
      }
    }
  }
  return f;
}
