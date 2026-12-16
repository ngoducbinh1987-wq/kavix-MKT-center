/* Bảng giá Kavix + So sánh F120 — lớp dữ liệu. Quyền được kiểm ở 3 lớp: action/route (máy chủ), hàm ở đây, và RLS/trigger trong DB
   (0060). Dữ liệu đối thủ chỉ đọc được khi phiên mang actor user:<id> đã được cấp 'intel' theo ID, hoặc tác vụ tuần
   system:pricing-f120. Không có đường nào cho Sales AI/agent đọc các bảng này. */
import type { PoolClient } from "pg";
import { AppError, sha256 } from "@/lib/util";
import {
  COMPETITORS, COMPETITOR_NAME, FORMULA_VERSION, SCOPE_SECTIONS, computeLine, pickLatest, ruleAt, fireClass, weekStartOf, addDays, normalizeCompetitor,
  type Competitor, type Doc, type Index, type KavixPrice, type Line, type Material, type Result, type Rule, type SkuSpec,
} from "./f120";

export const SYSTEM_ACTOR = "system:pricing-f120";
export const KAVIX_CHANNEL = "truc_tiep";
export const CHANNEL_VI: Record<string, string> = { truc_tiep: "Bán trực tiếp" };

export interface Viewer { userId: string; orgId: string; role: string }

// ---------------------------------------------------------------- quyền
export async function pricingAccess(c: PoolClient, v: Viewer): Promise<{ intel: boolean; bod: boolean }> {
  const r = (await c.query("select kmc.pricing_has('intel') intel, kmc.pricing_has('bod') bod")).rows[0];
  return { intel: !!r.intel, bod: v.role === "ceo" || !!r.bod };
}
export async function assertIntel(c: PoolClient, v: Viewer) {
  if (!(await pricingAccess(c, v)).intel) throw new AppError("FORBIDDEN", "Chỉ tài khoản được cấp quyền xem dữ liệu đối thủ (theo ID) mới truy cập được", 403, { audit: "pricing.intel", target: "f120" });
}

// ---------------------------------------------------------------- SKU F120 trong danh mục Kavix (MES + products), không viết cứng mã
export async function f120Scope(c: PoolClient): Promise<SkuSpec[]> {
  const rows = (await c.query(
    `select code sku, coalesce(sales_name, description, code) name, (spec->>'cores')::int cores, (spec->>'shield')::boolean shield from kmc.mes_products where code like 'F120-%'
     union all
     select p.sku, p.name, null, null from kmc.products p where p.sku like 'F120-%' and not exists (select 1 from kmc.mes_products m where m.code = p.sku)`)).rows;
  const out: SkuSpec[] = [];
  for (const r of rows) {
    const name = String(r.name ?? "");
    const cores = r.cores ?? (Number(/(\d+)\s*lõi/i.exec(name)?.[1]) || null);
    const sec = Number((/x\s*(\d+(?:[.,]\d+)?)\s*mm/i.exec(name)?.[1] ?? "").replace(",", "."));
    const shield = r.shield ?? (/không chống nhiễu/i.test(name) ? false : /chống nhiễu/i.test(name) ? true : null);
    if (cores !== 2 || !SCOPE_SECTIONS.includes(sec) || shield === null) continue;
    out.push({ sku: r.sku, cores: 2, section_mm2: sec, shielded: shield, label: `2 × ${String(sec).replace(".", ",")} mm², ${shield ? "có chống nhiễu" : "không chống nhiễu"}` });
  }
  return out.sort((a, b) => a.section_mm2 - b.section_mm2 || Number(b.shielded) - Number(a.shielded));
}

// ---------------------------------------------------------------- giá Kavix (price_policies kind = list_price)
const kavixCode = (sku: string, ch: string) => `KAVIX-LIST-${sku}-${ch}`;

export async function kavixPriceAt(c: PoolClient, sku: string, on: string): Promise<KavixPrice | null> {
  const r = (await c.query(
    `select id, version, (rules->>'price_vnd')::numeric price, to_char(effective_from,'YYYY-MM-DD') ef from kmc.price_policies
      where kind = 'list_price' and status = 'approved' and sku = $1 and coalesce(rules->>'channel','truc_tiep') = $2
        and effective_from <= $3::date and (effective_to is null or effective_to >= $3::date)
      order by effective_from desc limit 2`, [sku, KAVIX_CHANNEL, on])).rows;
  if (r.length !== 1) return null; // không có hoặc mâu thuẫn → không có giá đang áp dụng
  return { policy_id: r[0].id, version: r[0].version, price: Number(r[0].price), effective_from: r[0].ef };
}

export async function kavixPriceList(c: PoolClient) {
  return (await c.query(
    `select p.id, p.code, p.version, p.sku, p.status, p.rules, to_char(p.effective_from,'YYYY-MM-DD') effective_from, to_char(p.effective_to,'YYYY-MM-DD') effective_to,
            p.created_by, p.created_at, p.submitted_by, p.submitted_at, p.approved_at, p.decided_note, p.change_note, u.full_name approver
       from kmc.price_policies p left join kmc.users u on u.id = p.approved_by
      where p.kind = 'list_price' order by p.sku, p.version desc`)).rows;
}

export async function createKavixDraft(c: PoolClient, v: Viewer, a: { sku: string; price: number; effectiveFrom: string; note: string }) {
  if (!/^[A-Z0-9][A-Z0-9._-]{2,40}$/i.test(a.sku)) throw new AppError("BAD_SKU", "Mã SKU không hợp lệ", 422);
  if (!(a.price > 0) || a.price > 10_000_000) throw new AppError("BAD_PRICE", "Giá VNĐ/m chưa VAT phải > 0", 422);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.effectiveFrom)) throw new AppError("BAD_DATE", "Ngày hiệu lực không hợp lệ", 422);
  const known = (await c.query("select 1 from kmc.mes_products where code = $1 union select 1 from kmc.products where sku = $1", [a.sku])).rowCount;
  if (!known) throw new AppError("UNKNOWN_SKU", "SKU không có trong danh mục Kavix (MES/sản phẩm)", 422);
  const code = kavixCode(a.sku, KAVIX_CHANNEL);
  await c.query("select pg_advisory_xact_lock(hashtext($1))", [`kmc.price_code:${v.orgId}:${code}`]);
  const ver = Number((await c.query("select coalesce(max(version),0) + 1 v from kmc.price_policies where code = $1", [code])).rows[0].v);
  const rules = { price_vnd: a.price, unit: "m", currency: "VND", vat: "excluded", channel: KAVIX_CHANNEL };
  return (await c.query(
    `insert into kmc.price_policies (org_id, code, version, kind, sku, rules, effective_from, change_note) values ($1,$2,$3,'list_price',$4,$5,$6,$7) returning id`,
    [v.orgId, code, ver, a.sku, JSON.stringify(rules), a.effectiveFrom, a.note || null])).rows[0].id as string;
}

export async function setKavixStatus(c: PoolClient, v: Viewer, id: string, to: "pending" | "draft" | "approved" | "rejected", note: string) {
  const p = (await c.query("select status, kind from kmc.price_policies where id = $1 for update", [id])).rows[0];
  if (!p || p.kind !== "list_price") throw new AppError("NOT_FOUND", "Không thấy giá", 404);
  if (to === "approved" || to === "rejected") {
    if (!(await pricingAccess(c, v)).bod) throw new AppError("FORBIDDEN", "Chỉ BoD (CEO hoặc tài khoản được cấp quyền BoD) ban hành giá", 403, { audit: "pricing.kavix.approve", target: id });
    if (to === "approved") {
      // Ban hành thay thế (CEO 15/12/2026): giá duyệt mới có hiệu lực ngay từ ngày của nó. Bản đã duyệt cùng mã có ngày hiệu lực
      // từ ngày đó trở đi (trùng ngày hoặc hẹn sau) bị thay thế → chuyển "retired" (giữ lịch sử, audit); bản cũ hơn tự đóng trong trigger DB.
      await c.query(`update kmc.price_policies o set status = 'retired' from kmc.price_policies n
                      where n.id = $1 and o.org_id = n.org_id and o.code = n.code and o.id <> n.id and o.status = 'approved' and o.effective_from >= n.effective_from`, [id]);
    }
    await c.query(`update kmc.price_policies set status = $2, approved_by = case when $2 = 'approved' then $3::uuid else approved_by end,
                   approved_at = case when $2 = 'approved' then now() else approved_at end, decided_note = $4 where id = $1`, [id, to, v.userId, note || null]);
  } else if (to === "pending") {
    await c.query("update kmc.price_policies set status = 'pending', submitted_by = $2, submitted_at = now() where id = $1", [id, `user:${v.userId}`]);
  } else {
    await c.query("update kmc.price_policies set status = 'draft' where id = $1", [id]);
  }
}

// ---------------------------------------------------------------- chứng từ đối thủ
const D = (r: Record<string, unknown>): Doc => ({
  id: String(r.id), competitor: r.competitor as Competitor, issued_on: String(r.issued_on), valid_until: (r.valid_until as string) ?? null, currency: String(r.currency),
  vat_included: r.vat_included as boolean | null, vat_rate: r.vat_rate === null ? null : Number(r.vat_rate),
  copper_series: (r.copper_series as string) ?? null, copper_mode: (r.copper_mode as Doc["copper_mode"]) ?? null,
  copper_base_value: r.copper_base_value === null ? null : Number(r.copper_base_value), copper_base_unit: (r.copper_base_unit as string) ?? null,
});
const n = (x: unknown) => (x === null || x === undefined ? null : Number(x));
const L = (r: Record<string, unknown>): Line => ({
  id: String(r.id), doc_id: String(r.doc_id), kavix_sku: (r.kavix_sku as string) ?? null, cores: n(r.cores), section_mm2: n(r.section_mm2), shielded: r.shielded as boolean | null,
  fire_rating: (r.fire_rating as string) ?? null, fire_confirmed: !!r.fire_confirmed, price_kind: r.price_kind as Line["price_kind"], raw_price: Number(r.raw_price),
  raw_price_max: n(r.raw_price_max), currency: (r.currency as string) ?? null, price_unit: r.price_unit as Line["price_unit"], m_per_roll: n(r.m_per_roll),
  qty: n(r.qty), qty_unit: (r.qty_unit as string) ?? null, vat_included: r.vat_included as boolean | null, vat_rate: n(r.vat_rate), fx_rate: n(r.fx_rate),
  materials: ((r.materials as Material[]) ?? []).map((m) => ({ material: m.material, kg_per_m: n(m.kg_per_m), series: m.series ?? null, source: m.source ?? null })),
  fuel_cost_per_m: n(r.fuel_cost_per_m),
});
const DOC_COLS = `id, competitor, to_char(issued_on,'YYYY-MM-DD') issued_on, to_char(valid_until,'YYYY-MM-DD') valid_until, currency, vat_included, vat_rate,
  copper_series, copper_mode, copper_base_value, copper_base_unit`;

export interface DocInput {
  competitor: string; title: string; doc_no?: string; issued_on: string; valid_until?: string | null; currency: string;
  vat_included: boolean | null; vat_rate: number | null; vat_note?: string; delivery_terms?: string; payment_terms?: string; adjustment_clause?: string;
  copper_series?: string | null; copper_mode?: string | null; copper_base_value?: number | null; copper_base_unit?: string | null; copper_note?: string;
  source_kind: string; note?: string;
}

function checkDoc(a: DocInput): Competitor {
  const comp = normalizeCompetitor(a.competitor);
  if (!comp) throw new AppError("BAD_COMPETITOR", "Hãng không thuộc phạm vi (Việt Hàn, SPL, Hotion)", 422);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.issued_on)) throw new AppError("BAD_DATE", "Thiếu ngày phát hành báo giá", 422);
  if (a.valid_until && a.valid_until < a.issued_on) throw new AppError("BAD_DATE", "Ngày hết hiệu lực trước ngày phát hành — kiểm tra lại hai ngày", 422);
  if (a.vat_included === true && (a.vat_rate === null || !(a.vat_rate >= 0 && a.vat_rate <= 0.2))) throw new AppError("BAD_VAT", "Giá gồm VAT thì phải nhập thuế suất (vd 8 hoặc 10)", 422);
  return comp;
}

export async function createDoc(c: PoolClient, v: Viewer, a: DocInput): Promise<string> {
  await assertIntel(c, v);
  const comp = checkDoc(a);
  return (await c.query(
    `insert into kmc.competitor_docs (org_id, competitor, title, doc_no, issued_on, valid_until, currency, vat_included, vat_rate, vat_note, delivery_terms, payment_terms,
       adjustment_clause, copper_series, copper_mode, copper_base_value, copper_base_unit, copper_note, source_kind, note)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) returning id`,
    [v.orgId, comp, a.title || `Báo giá ${COMPETITOR_NAME[comp]} ${a.issued_on}`, a.doc_no || null, a.issued_on, a.valid_until || null, a.currency, a.vat_included, a.vat_rate,
     a.vat_note || null, a.delivery_terms || null, a.payment_terms || null, a.adjustment_clause || null, a.copper_series || null, a.copper_mode || null,
     a.copper_base_value ?? null, a.copper_base_unit || null, a.copper_note || null, a.source_kind, a.note || null])).rows[0].id;
}

export async function updateDoc(c: PoolClient, v: Viewer, id: string, a: DocInput) {
  await assertIntel(c, v);
  const comp = checkDoc(a);
  const r = await c.query(
    `update kmc.competitor_docs set competitor=$2, title=$3, doc_no=$4, issued_on=$5, valid_until=$6, currency=$7, vat_included=$8, vat_rate=$9, vat_note=$10, delivery_terms=$11,
       payment_terms=$12, adjustment_clause=$13, copper_series=$14, copper_mode=$15, copper_base_value=$16, copper_base_unit=$17, copper_note=$18, source_kind=$19, note=$20
     where id = $1 and status <> 'void'`,
    [id, comp, a.title, a.doc_no || null, a.issued_on, a.valid_until || null, a.currency, a.vat_included, a.vat_rate, a.vat_note || null, a.delivery_terms || null,
     a.payment_terms || null, a.adjustment_clause || null, a.copper_series || null, a.copper_mode || null, a.copper_base_value ?? null, a.copper_base_unit || null,
     a.copper_note || null, a.source_kind, a.note || null]);
  if (!r.rowCount) throw new AppError("NOT_FOUND", "Không thấy chứng từ (hoặc đã hủy)", 404);
}

export async function addDocFile(c: PoolClient, v: Viewer, docId: string, f: { name: string; type: string; bytes: Buffer }) {
  await assertIntel(c, v);
  if (!f.bytes.length) return;
  if (f.bytes.length > 4 * 1024 * 1024) throw new AppError("TOO_BIG", "Tệp tối đa 4 MB", 413);
  if (!/\.(pdf|png|jpe?g|webp|xlsx?|csv)$/i.test(f.name)) throw new AppError("BAD_FILE", "Chỉ nhận PDF, ảnh, Excel hoặc CSV", 422);
  await c.query(
    `insert into kmc.competitor_doc_files (org_id, doc_id, file_name, mime_type, size_bytes, sha256, bytes) values ($1,$2,$3,$4,$5,$6,$7) on conflict (doc_id, sha256) do nothing`,
    [v.orgId, docId, f.name.slice(0, 200), f.type.slice(0, 100) || null, f.bytes.length, sha256(f.bytes), f.bytes]);
}

export interface LineInput {
  spec_text: string; kavix_sku: string | null; cores: number | null; section_mm2: number | null; shielded: boolean | null; fire_rating: string | null; fire_confirmed: boolean;
  fire_note?: string; price_kind: string; raw_price: number | null; raw_price_max: number | null; raw_price_text?: string; currency: string | null; price_unit: string;
  m_per_roll: number | null; qty: number | null; qty_unit?: string; vat_included: boolean | null; vat_rate: number | null; fx_rate: number | null; fx_note?: string;
  materials: Material[]; fuel_cost_per_m: number | null; fuel_note?: string; note?: string;
}

export async function upsertLine(c: PoolClient, v: Viewer, docId: string, lineId: string | null, a: LineInput) {
  await assertIntel(c, v);
  if (!a.spec_text) throw new AppError("BAD_LINE", "Thiếu quy cách nguyên văn", 422);
  if (!(Number(a.raw_price) > 0)) throw new AppError("BAD_LINE", "Thiếu giá ghi trên chứng từ", 422);
  if (a.raw_price_max !== null && a.raw_price_max < a.raw_price!) throw new AppError("BAD_LINE", "Đầu trên khoảng giá nhỏ hơn đầu dưới", 422);
  if (a.price_unit === "roll" && !(Number(a.m_per_roll) > 0)) throw new AppError("BAD_LINE", "Giá theo cuộn thì phải nhập số mét/cuộn", 422);
  if (a.vat_included === true && a.vat_rate === null) throw new AppError("BAD_LINE", "Dòng gồm VAT thì phải có thuế suất", 422);
  for (const m of a.materials) if (!/^[a-z_]{2,20}$/.test(m.material) || (m.kg_per_m !== null && !(m.kg_per_m > 0 && m.kg_per_m < 5))) throw new AppError("BAD_LINE", `Định mức ${m.material} không hợp lệ (kg/m)`, 422);
  if (a.kavix_sku && !(await f120Scope(c)).some((s) => s.sku === a.kavix_sku)) throw new AppError("BAD_SKU", "SKU Kavix không thuộc phạm vi so sánh F120", 422);
  const vals = [a.spec_text, a.kavix_sku, a.cores, a.section_mm2, a.shielded, a.fire_rating, a.fire_confirmed, a.fire_note || null, a.price_kind, a.raw_price, a.raw_price_max,
    a.raw_price_text || null, a.currency, a.price_unit, a.m_per_roll, a.qty, a.qty_unit || null, a.vat_included, a.vat_rate, a.fx_rate, a.fx_note || null,
    JSON.stringify(a.materials), a.fuel_cost_per_m, a.fuel_note || null, a.note || null];
  if (lineId) {
    const r = await c.query(
      `update kmc.competitor_quote_lines set spec_text=$3, kavix_sku=$4, cores=$5, section_mm2=$6, shielded=$7, fire_rating=$8, fire_confirmed=$9, fire_note=$10, price_kind=$11,
         raw_price=$12, raw_price_max=$13, raw_price_text=$14, currency=$15, price_unit=$16, m_per_roll=$17, qty=$18, qty_unit=$19, vat_included=$20, vat_rate=$21, fx_rate=$22,
         fx_note=$23, materials=$24, fuel_cost_per_m=$25, fuel_note=$26, note=$27 where id = $1 and doc_id = $2`, [lineId, docId, ...vals]);
    if (!r.rowCount) throw new AppError("NOT_FOUND", "Không thấy dòng hàng", 404);
    return lineId;
  }
  const no = Number((await c.query("select coalesce(max(line_no),0)+1 n from kmc.competitor_quote_lines where doc_id = $1", [docId])).rows[0].n);
  return (await c.query(
    `insert into kmc.competitor_quote_lines (org_id, doc_id, line_no, spec_text, kavix_sku, cores, section_mm2, shielded, fire_rating, fire_confirmed, fire_note, price_kind, raw_price,
       raw_price_max, raw_price_text, currency, price_unit, m_per_roll, qty, qty_unit, vat_included, vat_rate, fx_rate, fx_note, materials, fuel_cost_per_m, fuel_note, note)
     values ($1,$2,$3,${vals.map((_, i) => `$${i + 4}`).join(",")}) returning id`, [v.orgId, docId, no, ...vals])).rows[0].id as string;
}

/** Xác nhận chứng từ sau khi xem trước: kiểm các trường bắt buộc, rồi khóa trạng thái 'confirmed'. */
export async function confirmDoc(c: PoolClient, v: Viewer, docId: string) {
  await assertIntel(c, v);
  const d = (await c.query("select * from kmc.competitor_docs where id = $1 for update", [docId])).rows[0];
  if (!d) throw new AppError("NOT_FOUND", "Không thấy chứng từ", 404);
  if (d.status === "void") throw new AppError("VOID", "Chứng từ đã hủy", 409);
  const lines = (await c.query("select * from kmc.competitor_quote_lines where doc_id = $1", [docId])).rows;
  if (!lines.length) throw new AppError("NO_LINES", "Chứng từ chưa có dòng hàng", 422);
  const nFiles = Number((await c.query("select count(*) n from kmc.competitor_doc_files where doc_id = $1", [docId])).rows[0].n);
  if (!nFiles && d.source_kind !== "manual") throw new AppError("NO_FILE", "Chưa tải lên chứng từ gốc", 422);
  for (const l of lines) {
    const vat = l.vat_included ?? d.vat_included;
    if (vat === null) throw new AppError("VAT_UNKNOWN", `Dòng ${l.line_no}: chưa xác định giá gồm hay chưa gồm VAT`, 422);
  }
  await c.query("update kmc.competitor_docs set status = 'confirmed', confirmed_by = $2, confirmed_at = now() where id = $1", [docId, v.userId]);
}

export async function voidDoc(c: PoolClient, v: Viewer, docId: string, note: string) {
  await assertIntel(c, v);
  if (!note) throw new AppError("NOTE", "Nhập lý do hủy", 422);
  await c.query("update kmc.competitor_docs set status = 'void', note = coalesce(note || ' | ', '') || 'Hủy: ' || $2 where id = $1", [docId, note]);
}

// ---------------------------------------------------------------- chỉ số thị trường, quy tắc
export async function addIndex(c: PoolClient, v: Viewer, a: { series: string; period_kind: string; as_of: string; value: number; unit: string; source: string; source_url?: string; note?: string }) {
  await assertIntel(c, v);
  if (!/^[a-z0-9_]{2,40}$/.test(a.series)) throw new AppError("BAD", "Tên chuỗi chỉ gồm a-z, 0-9, _", 422);
  if (!(a.value > 0)) throw new AppError("BAD", "Giá trị phải > 0", 422);
  if (a.source.trim().length < 3) throw new AppError("BAD", "Bắt buộc ghi nguồn dữ liệu", 422);
  let asOf = a.as_of;
  if (a.period_kind === "month_avg") asOf = asOf.slice(0, 7) + "-01";
  // Thay số cũ cùng kỳ: hủy bản cũ (giữ lịch sử), thêm bản mới.
  await c.query("update kmc.market_indices set status = 'void' where series = $1 and period_kind = $2 and as_of = $3 and status = 'active'", [a.series, a.period_kind, asOf]);
  await c.query(
    `insert into kmc.market_indices (org_id, series, period_kind, as_of, value, unit, source, source_url, note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [v.orgId, a.series, a.period_kind, asOf, a.value, a.unit, a.source.trim(), a.source_url || null, a.note || null]);
}
export async function voidIndex(c: PoolClient, v: Viewer, id: string) {
  await assertIntel(c, v);
  await c.query("update kmc.market_indices set status = 'void' where id = $1", [id]);
}

export async function addRule(c: PoolClient, v: Viewer, a: { competitor: string; effective_from: string; price_kind: string; factors: { label: string; k: number }[];
  pass_through: { copper: number; plastic: number; fuel: number }; confirmed: boolean; copper_series: string | null; copper_mode: string | null; note: string }) {
  await assertIntel(c, v);
  const comp = normalizeCompetitor(a.competitor);
  if (!comp) throw new AppError("BAD", "Hãng không hợp lệ", 422);
  for (const f of a.factors) if (!(f.k > 0.5 && f.k < 2)) throw new AppError("BAD", "Hệ số phải trong (0,5; 2)", 422);
  for (const k of Object.values(a.pass_through)) if (!(k >= 0 && k <= 1.5)) throw new AppError("BAD", "Tỷ lệ chuyển giá trong [0; 1,5]", 422);
  const prev = (await c.query(`select id, to_char(effective_from,'YYYY-MM-DD') ef from kmc.competitor_rules where competitor = $1 and effective_to is null order by effective_from desc`, [comp])).rows;
  for (const p of prev) {
    if (p.ef >= a.effective_from) throw new AppError("OVERLAP", `Đã có quy tắc hiệu lực từ ${p.ef}; chọn ngày sau đó`, 409);
    await c.query("update kmc.competitor_rules set effective_to = $2::date - 1 where id = $1", [p.id, a.effective_from]);
  }
  await c.query(
    `insert into kmc.competitor_rules (org_id, competitor, effective_from, price_kind, factors, pass_through, pass_through_confirmed, copper_series, copper_mode, note)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [v.orgId, comp, a.effective_from, a.price_kind, JSON.stringify(a.factors), JSON.stringify(a.pass_through), a.confirmed, a.copper_series, a.copper_mode, a.note || null]);
}

// ---------------------------------------------------------------- tính so sánh theo tuần
export interface RunOut { runId: string; week: string; written: number; unchanged: number; retired: number; errors: { sku: string; competitor: string; error: string }[]; skipped?: string }

/** Tính kết quả tuần. Idempotent: khóa theo (org, tuần); kết quả trùng đầu vào không ghi thêm; lỗi một SKU/nguồn không xóa kết quả hợp lệ cũ. */
export async function runComparison(c: PoolClient, orgId: string, o: { week?: string; today: string; trigger: "schedule" | "manual" | "data_change" }): Promise<RunOut> {
  const week = o.week ?? weekStartOf(o.today);
  if (week !== weekStartOf(week)) throw new AppError("BAD_WEEK", "Tuần phải bắt đầu thứ Hai", 422);
  if (week > weekStartOf(o.today)) throw new AppError("BAD_WEEK", "Không tính tuần tương lai", 422);
  const weekEnd = addDays(week, 6);
  const calcDate = o.today < week ? week : o.today > weekEnd ? weekEnd : o.today;
  await c.query("select pg_advisory_xact_lock(hashtext($1))", [`kmc.pricing_f120:${orgId}:${week}`]);
  if (o.trigger === "schedule") {
    const done = (await c.query("select 1 from kmc.price_comparison_runs where week_start = $1 and trigger = 'schedule' and status in ('ok','partial')", [week])).rowCount;
    if (done) return { runId: "", week, written: 0, unchanged: 0, retired: 0, errors: [], skipped: "đã chạy theo lịch tuần này" };
  }
  const runId = (await c.query(
    "insert into kmc.price_comparison_runs (org_id, week_start, calc_date, trigger, formula_version) values ($1,$2,$3,$4,$5) returning id",
    [orgId, week, calcDate, o.trigger, FORMULA_VERSION])).rows[0].id as string;

  const scope = await f120Scope(c);
  const docs = (await c.query(`select ${DOC_COLS} from kmc.competitor_docs where status = 'confirmed'`)).rows.map(D);
  const out: RunOut = { runId, week, written: 0, unchanged: 0, retired: 0, errors: [] };
  const errored = new Set<string>();
  const lines: Line[] = [];
  // Dòng dữ liệu hỏng chỉ làm lỗi cặp SKU/hãng của nó (kết quả hợp lệ cũ giữ nguyên), không làm hỏng cả lần chạy.
  for (const r of docs.length ? (await c.query("select * from kmc.competitor_quote_lines where doc_id = any($1::uuid[])", [docs.map((d) => d.id)])).rows : []) {
    try { lines.push(L(r)); } catch (e) {
      const comp = docs.find((d) => d.id === r.doc_id)!.competitor;
      errored.add(`${r.kavix_sku}|${comp}`);
      out.errors.push({ sku: String(r.kavix_sku ?? "?"), competitor: comp, error: `Dòng ${r.line_no}: dữ liệu không đọc được (${(e as Error).message.slice(0, 120)})` });
    }
  }
  const rules = (await c.query(`select id, competitor, to_char(effective_from,'YYYY-MM-DD') effective_from, to_char(effective_to,'YYYY-MM-DD') effective_to, price_kind, factors,
                                       pass_through, pass_through_confirmed, copper_series, copper_mode from kmc.competitor_rules`)).rows as Rule[];
  const idx = (await c.query(`select id, series, period_kind, to_char(as_of,'YYYY-MM-DD') as_of, value::float8 value, unit, source from kmc.market_indices
                               where status = 'active' and as_of <= $1`, [calcDate])).rows as Index[];

  const keep = new Set<string>();
  for (const sku of scope) {
    let kavix: KavixPrice | null = null;
    try { kavix = await kavixPriceAt(c, sku.sku, calcDate); } catch { kavix = null; }
    for (const comp of COMPETITORS) {
      const key = `${sku.sku}|${comp}`;
      if (errored.has(key)) continue;
      await c.query("savepoint pricing_key");
      try {
        const pick = pickLatest(sku, comp, docs, lines, calcDate);
        if (!pick) continue;
        const rule = ruleAt(rules, comp, calcDate);
        for (const { line, f120 } of pick.lines) {
          const r = computeLine({ sku, comp, doc: pick.doc, line, rule, idx, calcDate, kavix, f120 });
          keep.add(`${key}|${line.id}`);
          if (await writeResult(c, orgId, runId, week, r)) out.written++; else out.unchanged++;
        }
        await c.query("release savepoint pricing_key");
      } catch (e) {
        await c.query("rollback to savepoint pricing_key");
        errored.add(key);
        out.errors.push({ sku: sku.sku, competitor: comp, error: (e instanceof Error ? e.message : String(e)).slice(0, 300) });
      }
    }
  }
  // Dòng không còn là báo giá gốc phù hợp (chứng từ hủy/mới hơn/ghép lại): hạ khỏi "hiện tại", giữ lịch sử. Không đụng cặp bị lỗi.
  const cur = (await c.query("select id, kavix_sku, competitor, line_id from kmc.price_comparisons where week_start = $1 and is_current", [week])).rows;
  for (const r of cur) {
    if (errored.has(`${r.kavix_sku}|${r.competitor}`) || keep.has(`${r.kavix_sku}|${r.competitor}|${r.line_id}`)) continue;
    await c.query("update kmc.price_comparisons set is_current = false where id = $1", [r.id]);
    out.retired++;
  }
  await c.query("update kmc.price_comparison_runs set status = $2, counts = $3, errors = $4, finished_at = now() where id = $1",
    [runId, out.errors.length ? "partial" : "ok", JSON.stringify({ written: out.written, unchanged: out.unchanged, retired: out.retired, skus: scope.length }), JSON.stringify(out.errors)]);
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1, kmc.current_actor(), 'pricing_f120.run', 'price_comparison_run', $2, $3)",
    [orgId, runId, JSON.stringify({ week, trigger: o.trigger, written: out.written, unchanged: out.unchanged, retired: out.retired, errors: out.errors.length })]);
  return out;
}

/** SPL dòng 30PH (dưới F120): chỉ để THAM KHẢO trên bảng ma trận (CEO 14/12/2026 23:44). Tính cùng công thức nội suy,
 *  không lưu vào kết quả so sánh, không bao giờ là chênh lệch chính thức. Trả giá thị trường theo SKU. */
export async function splLowerFireRef(c: PoolClient, calcDate: string): Promise<{ sku: string; market: number | null; line_id: string; spec: string; fire: string }[]> {
  const scope = await f120Scope(c);
  const docs = (await c.query(`select ${DOC_COLS} from kmc.competitor_docs where status = 'confirmed' and competitor = 'spl' and issued_on <= $1 order by issued_on desc`, [calcDate])).rows.map(D);
  if (!docs.length) return [];
  const raw = (await c.query("select * from kmc.competitor_quote_lines where doc_id = any($1::uuid[])", [docs.map((d) => d.id)])).rows;
  const lines = raw.map(L);
  const specOf = new Map(raw.map((r) => [String(r.id), String(r.spec_text)]));
  const rules = (await c.query(`select id, competitor, to_char(effective_from,'YYYY-MM-DD') effective_from, to_char(effective_to,'YYYY-MM-DD') effective_to, price_kind, factors,
                                       pass_through, pass_through_confirmed, copper_series, copper_mode from kmc.competitor_rules`)).rows as Rule[];
  const idx = (await c.query(`select id, series, period_kind, to_char(as_of,'YYYY-MM-DD') as_of, value::float8 value, unit, source from kmc.market_indices
                               where status = 'active' and as_of <= $1`, [calcDate])).rows as Index[];
  const out: { sku: string; market: number | null; line_id: string; spec: string; fire: string }[] = [];
  for (const sku of scope) {
    for (const d of docs) {
      const l = lines.find((x) => x.doc_id === d.id && x.kavix_sku === sku.sku && x.cores === sku.cores && x.section_mm2 === sku.section_mm2 && x.shielded === sku.shielded
        && fireClass(x.fire_rating) === "other");
      if (!l) continue;
      const r = computeLine({ sku, comp: "spl", doc: d, line: l, rule: ruleAt(rules, "spl", calcDate), idx, calcDate, kavix: null, f120: false });
      out.push({ sku: sku.sku, market: r.market_low, line_id: l.id, spec: specOf.get(l.id) ?? "", fire: l.fire_rating ?? "" });
      break;
    }
  }
  return out;
}

async function writeResult(c: PoolClient, orgId: string, runId: string, week: string, r: Result): Promise<boolean> {
  const cur = (await c.query(
    "select id, inputs_hash, revision from kmc.price_comparisons where week_start = $1 and kavix_sku = $2 and competitor = $3 and line_id = $4 and is_current for update",
    [week, r.kavix_sku, r.competitor, r.line_id])).rows[0];
  if (cur && cur.inputs_hash === r.inputs_hash) return false;
  if (cur) await c.query("update kmc.price_comparisons set is_current = false where id = $1", [cur.id]);
  await c.query(
    `insert into kmc.price_comparisons (org_id, run_id, week_start, calc_date, kavix_sku, competitor, line_id, doc_id, revision, status, kavix_price, kavix_policy_id,
       base_low, base_high, d_copper, d_plastic, d_fuel, interp_low, interp_high, factor, market_low, market_high, diff_vnd_low, diff_vnd_high, diff_pct_low, diff_pct_high,
       missing, assumptions, inputs, steps, formula_version, inputs_hash)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32)`,
    [orgId, runId, week, r.calc_date, r.kavix_sku, r.competitor, r.line_id, r.doc_id, (cur?.revision ?? 0) + 1, r.status, r.kavix_price, r.kavix_policy_id,
     r.base_low, r.base_high, r.d_copper, r.d_plastic, r.d_fuel, r.interp_low, r.interp_high, r.factor, r.market_low, r.market_high,
     r.diff_vnd_low, r.diff_vnd_high, r.diff_pct_low, r.diff_pct_high, r.missing, r.assumptions, JSON.stringify(r.inputs), JSON.stringify(r.steps), r.formula_version, r.inputs_hash]);
  return true;
}

// ---------------------------------------------------------------- lịch tuần: 08:00 thứ Hai Asia/Ho_Chi_Minh (bước trong tick hiện có)
export function scheduleDue(now: Date, cfg: { isodow?: number; hour?: number } = {}): { due: boolean; week: string; today: string } {
  const ict = new Date(now.getTime() + 7 * 3600_000);
  const today = ict.toISOString().slice(0, 10);
  const week = weekStartOf(today);
  const dueAt = new Date(`${addDays(week, (cfg.isodow ?? 1) - 1)}T${String(cfg.hour ?? 8).padStart(2, "0")}:00:00+07:00`);
  return { due: now >= dueAt, week, today };
}

export async function scheduledRun(c: PoolClient, orgId: string, now = new Date()): Promise<RunOut | null> {
  const cfg = (await c.query("select value from kmc.org_settings where key = 'pricing_f120'")).rows[0]?.value?.weekly ?? {};
  const s = scheduleDue(now, cfg);
  if (!s.due) return null;
  const st = (await c.query(
    `select count(*) filter (where status in ('ok','partial')) done, count(*) filter (where status = 'failed') failed,
            max(started_at) filter (where status = 'failed') last_fail from kmc.price_comparison_runs where week_start = $1 and trigger = 'schedule'`, [s.week])).rows[0];
  if (Number(st.done) > 0 || Number(st.failed) >= 5) return null;
  if (st.last_fail && now.getTime() - new Date(st.last_fail).getTime() < 30 * 60_000) return null;
  return runComparison(c, orgId, { week: s.week, today: s.today, trigger: "schedule" });
}

/** Dữ liệu đổi (chứng từ xác nhận/hủy, dòng hàng, chỉ số, quy tắc, giá Kavix ban hành) sau lần tính gần nhất của tuần hiện tại → tự tính lại.
 *  Chỉ khi tuần này đã có lần chạy; lỗi gần (< 30 phút) thì chờ. Idempotent: số không đổi thì không sinh bản mới. */
export async function dataChangedRun(c: PoolClient, orgId: string, now = new Date()): Promise<RunOut | null> {
  const today = new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
  const week = weekStartOf(today);
  const st = (await c.query(
    `select max(started_at) filter (where status in ('ok','partial')) last_ok, max(started_at) filter (where status = 'failed') last_fail
       from kmc.price_comparison_runs where week_start = $1`, [week])).rows[0];
  if (!st.last_ok) return null;
  if (st.last_fail && st.last_fail > st.last_ok && now.getTime() - new Date(st.last_fail).getTime() < 30 * 60_000) return null;
  const ch = (await c.query(
    `select greatest(
       (select max(updated_at) from kmc.competitor_docs), (select max(greatest(created_at, updated_at)) from kmc.competitor_quote_lines),
       (select max(created_at) from kmc.market_indices), (select max(created_at) from kmc.competitor_rules),
       (select max(greatest(approved_at, created_at)) from kmc.price_policies where kind = 'list_price')) t`)).rows[0].t;
  if (!ch || new Date(ch) <= new Date(st.last_ok)) return null;
  return runComparison(c, orgId, { week, today, trigger: "data_change" });
}

export async function noteFailedRun(c: PoolClient, orgId: string, week: string, err: string) {
  await c.query("insert into kmc.price_comparison_runs (org_id, week_start, calc_date, trigger, status, formula_version, errors, finished_at) values ($1,$2,$2,'schedule','failed',$3,$4,now())",
    [orgId, week, FORMULA_VERSION, JSON.stringify([{ error: err.slice(0, 300) }])]);
}

// ---------------------------------------------------------------- đọc cho giao diện / xuất
export async function comparisonWeeks(c: PoolClient): Promise<string[]> {
  return (await c.query("select distinct to_char(week_start,'YYYY-MM-DD') w from kmc.price_comparisons order by 1 desc limit 60")).rows.map((r) => r.w);
}

export async function comparisonRows(c: PoolClient, week: string, f: { sku?: string; section?: number; shielded?: boolean; competitors?: Competitor[] } = {}) {
  const rows = (await c.query(
    `select p.*, to_char(p.week_start,'YYYY-MM-DD') week, to_char(p.calc_date,'YYYY-MM-DD') calc, d.title doc_title, to_char(d.issued_on,'YYYY-MM-DD') issued_on,
            to_char(d.valid_until,'YYYY-MM-DD') valid_until, l.spec_text, l.qty, l.qty_unit, l.line_no,
            (select max(created_at) from kmc.price_comparisons o where o.kavix_sku = p.kavix_sku and o.competitor = p.competitor and o.line_id = p.line_id and o.status = 'ok') last_ok_at
       from kmc.price_comparisons p join kmc.competitor_docs d on d.id = p.doc_id join kmc.competitor_quote_lines l on l.id = p.line_id
      where p.week_start = $1 and p.is_current
        and ($2::text is null or p.kavix_sku = $2) and ($3::text[] is null or p.competitor = any($3))
      order by p.kavix_sku, p.competitor, l.line_no`,
    [week, f.sku ?? null, f.competitors?.length ? f.competitors : null])).rows;
  return rows;
}

export async function lastRuns(c: PoolClient, limit = 10) {
  return (await c.query(`select id, to_char(week_start,'YYYY-MM-DD') week, trigger, status, counts, errors, started_by, started_at, finished_at
                           from kmc.price_comparison_runs order by started_at desc limit $1`, [limit])).rows;
}

export function toCsv(rows: Record<string, unknown>[]): string {
  const cols = ["week", "kavix_sku", "competitor", "spec_text", "qty", "status", "kavix_price", "market_low", "market_high", "diff_vnd_low", "diff_vnd_high", "diff_pct_low", "diff_pct_high",
    "base_low", "d_copper", "d_plastic", "d_fuel", "factor", "issued_on", "calc", "formula_version", "missing"];
  const esc = (v: unknown) => {
    if (typeof v === "number" || (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v))) return String(v);
    const s = v === null || v === undefined ? "" : Array.isArray(v) ? v.join(" | ") : v instanceof Date ? v.toISOString() : String(v);
    return /[",\n;]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s;
  };
  return "﻿" + [cols.join(","), ...rows.map((r) => cols.map((k) => esc(k === "competitor" ? COMPETITOR_NAME[r[k] as Competitor] ?? r[k] : r[k])).join(","))].join("\n");
}
