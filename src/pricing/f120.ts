/* So sánh giá thị trường F120 — phần tính THUẦN (không DB, không AI), để kiểm thử và tái hiện.
   Quy tắc (CEO 14/12/2026):
   - Giá cơ sở = giá nguyên văn → VNĐ/m (đơn vị cuộn/km, tỷ giá) → chưa VAT (chia (1 + thuế suất) đúng MỘT lần, chỉ khi chứng từ
     ghi gồm VAT và có thuế suất; không mặc định 8%).
   - Nội suy = giá cơ sở + Δ đồng + Δ nhựa/vật liệu + Δ nhiên liệu, luôn tính từ báo giá gốc (không cộng dồn theo tuần).
     Δ vật liệu = định mức kg/m × (đơn giá/kg hiện tại − đơn giá/kg kỳ gốc) × tỷ lệ chuyển giá.
     Δ nhiên liệu = cước nhiên liệu gốc VNĐ/m × (chỉ số dầu hiện tại / chỉ số gốc − 1) × hệ số chuyển giá (không nhân cả giá cáp).
   - Giá bán thị trường = nội suy × hệ số thương mại của hãng (đúng một lần, theo quy tắc hiệu lực tại ngày tính).
   - Chênh lệch = Kavix − đối thủ; % = (Kavix − đối thủ) / đối thủ × 100. Dương = Kavix cao hơn.
   - Thiếu dữ liệu → ghi rõ phần thiếu, KHÔNG thay bằng 0, không tạo giá giả. Giữ số lẻ; chỉ làm tròn khi hiển thị. */
import { canonicalJson, sha256, stripAccents } from "@/lib/util";

export const FORMULA_VERSION = "f120-cmp-v2-2026-12-14"; // v2: thiếu định mức nhựa → Δ nhựa = 0 (giả định, CEO 14/12 23:29)
export type Competitor = "viet_han" | "spl" | "hotion";
export const COMPETITORS: Competitor[] = ["viet_han", "spl", "hotion"];
export const COMPETITOR_NAME: Record<Competitor, string> = { viet_han: "Việt Hàn", spl: "SPL", hotion: "Hotion" };
/** Phạm vi so sánh ban đầu: F120 hai lõi, 4 tiết diện, có và không chống nhiễu. */
export const SCOPE_SECTIONS = [0.75, 1, 1.5, 2.5];

/** "SLP" → SPL, "Hottion" → Hotion, "Viet Han"/"Việt Hàn" → Việt Hàn. */
export function normalizeCompetitor(s: string | null | undefined): Competitor | null {
  const k = stripAccents(String(s ?? "")).replace(/[^a-z0-9]/g, "");
  if (k === "vh" || k.startsWith("viethan")) return "viet_han";
  if (k === "spl" || k === "slp" || k.startsWith("spl") || k.startsWith("slp")) return "spl";
  if (k === "hotion" || k === "hottion" || k.startsWith("hotion") || k.startsWith("hottion")) return "hotion";
  return null;
}

export type PriceKind = "oem" | "sale" | "exw" | "list" | "other";
export const PRICE_KIND_VI: Record<PriceKind, string> = { oem: "Giá OEM", sale: "Giá bán (xuất kho)", exw: "Giá EXW", list: "Giá niêm yết", other: "Khác" };
export type Status = "ok" | "pending_f120" | "partial" | "no_base";
export const STATUS_VI: Record<Status, string> = { ok: "Đã đối chiếu", pending_f120: "Chờ xác nhận F120", partial: "Thiếu dữ liệu nội suy", no_base: "Không chuẩn hóa được" };

export interface Material { material: string; kg_per_m: number | null; series?: string | null; source?: string | null }
export interface Doc {
  id: string; competitor: Competitor; issued_on: string; valid_until: string | null; currency: string; vat_included: boolean | null; vat_rate: number | null;
  copper_series: string | null; copper_mode: "prev_month_avg" | "spot" | "stated" | null; copper_base_value: number | null; copper_base_unit: string | null;
}
export interface Line {
  id: string; doc_id: string; kavix_sku: string | null; cores: number | null; section_mm2: number | null; shielded: boolean | null;
  fire_rating: string | null; fire_confirmed: boolean; price_kind: PriceKind; raw_price: number; raw_price_max: number | null;
  currency: string | null; price_unit: "m" | "roll" | "km"; m_per_roll: number | null; qty: number | null; qty_unit: string | null;
  vat_included: boolean | null; vat_rate: number | null; fx_rate: number | null; materials: Material[]; fuel_cost_per_m: number | null;
}
export interface Rule {
  id: string; competitor: Competitor; effective_from: string; effective_to: string | null; price_kind: "oem" | "sale" | "exw";
  factors: { label: string; k: number }[]; pass_through: { copper?: number; plastic?: number; fuel?: number }; pass_through_confirmed: boolean;
  copper_series: string | null; copper_mode: "prev_month_avg" | "spot" | "stated" | null;
}
export interface Index { id: string; series: string; period_kind: "day" | "month_avg" | "week_avg"; as_of: string; value: number; unit: string; source: string }
export interface KavixPrice { policy_id: string; version: number; price: number; effective_from: string }
export interface SkuSpec { sku: string; cores: number; section_mm2: number; shielded: boolean; label: string }

export interface Step { label: string; value: number | null; unit?: string; note?: string }
export interface Result {
  status: Status; kavix_sku: string; competitor: Competitor; line_id: string; doc_id: string; calc_date: string;
  kavix_price: number | null; kavix_policy_id: string | null;
  base_low: number | null; base_high: number | null; d_copper: number | null; d_plastic: number | null; d_fuel: number | null;
  interp_low: number | null; interp_high: number | null; factor: number | null; market_low: number | null; market_high: number | null;
  diff_vnd_low: number | null; diff_vnd_high: number | null; diff_pct_low: number | null; diff_pct_high: number | null;
  missing: string[]; assumptions: string[]; steps: Step[]; inputs: Record<string, unknown>; inputs_hash: string; formula_version: string;
}

// ---------------------------------------------------------------- ngày, chỉ số
export function weekStartOf(d: string): string {
  const t = new Date(d + "T00:00:00Z");
  const dow = (t.getUTCDay() + 6) % 7; // 0 = thứ Hai
  t.setUTCDate(t.getUTCDate() - dow);
  return t.toISOString().slice(0, 10);
}
export const addDays = (d: string, n: number) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const monthEnd = (first: string) => { const t = new Date(first + "T00:00:00Z"); t.setUTCMonth(t.getUTCMonth() + 1); t.setUTCDate(0); return t.toISOString().slice(0, 10); };
export function prevMonthStart(d: string): string {
  const t = new Date(d.slice(0, 7) + "-01T00:00:00Z");
  t.setUTCMonth(t.getUTCMonth() - 1);
  return t.toISOString().slice(0, 10);
}

/** Giá trị mới nhất có ngày ≤ d (ưu tiên số liệu ngày, rồi bình quân tuần). */
export function spotAt(idx: Index[], series: string, d: string): Index | null {
  const c = idx.filter((x) => x.series === series && x.period_kind !== "month_avg" && x.as_of <= d)
    .sort((a, b) => (a.as_of === b.as_of ? (a.period_kind === "day" ? -1 : 1) : a.as_of < b.as_of ? 1 : -1));
  return c[0] ?? null;
}
/** Bình quân tháng trước của ngày d; thiếu tháng đó thì lấy tháng gần nhất trước đó (đánh dấu giả định). */
export function prevMonthAvg(idx: Index[], series: string, d: string): { ix: Index; exact: boolean; target: string } | null {
  const target = prevMonthStart(d);
  const c = idx.filter((x) => x.series === series && x.period_kind === "month_avg" && x.as_of <= target).sort((a, b) => (a.as_of < b.as_of ? 1 : -1));
  return c[0] ? { ix: c[0], exact: c[0].as_of === target, target } : null;
}

const FX_SERIES: Record<string, string> = { USD: "fx_usd_vnd", CNY: "fx_cny_vnd" };
/** Đổi giá chỉ số về VNĐ/kg (tỷ giá lấy tại cùng ngày dữ liệu). Trả null nếu thiếu tỷ giá hoặc đơn vị không hỗ trợ. */
export function toVndPerKg(ix: Index, idx: Index[], at: string): { v: number; fx?: Index } | null {
  const m = /^(VND|USD|CNY)\/(kg|t)$/i.exec(ix.unit.replace(/\s/g, "").replace(/tấn|ton|mt/i, "t"));
  if (!m) return null;
  const cur = m[1].toUpperCase();
  const perKg = m[2].toLowerCase() === "t" ? ix.value / 1000 : ix.value;
  if (cur === "VND") return { v: perKg };
  const fx = spotAt(idx, FX_SERIES[cur], at);
  return fx ? { v: perKg * fx.value, fx } : null;
}

// ---------------------------------------------------------------- quy cách, F120
export function parseSpec(text: string): { cores: number | null; section_mm2: number | null; shielded: boolean | null } {
  const t = stripAccents(text);
  const m = /(\d{1,2})\s*(?:c|core|loi|lõi)?\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(?:mm2|mm²|mm|sqmm)?/i.exec(t);
  const cores = m ? Number(m[1]) : null;
  const section_mm2 = m ? Number(m[2].replace(",", ".")) : null;
  let shielded: boolean | null = null;
  if (/khong chong nhieu|unshield|khong bong|non[- ]?shield/.test(t)) shielded = false;
  else if (/chong nhieu|shield|screen|bong nhom|al\/?pet|alu|\bfrs\b/.test(t)) shielded = true;
  return { cores, section_mm2, shielded };
}

/** Phân loại cấp chịu lửa: 'f120' / 'above' (trên 120 phút, vd F180) / 'unknown' / 'other' (dưới 120 phút, vd 30PH — không dùng).
 *  CEO 14/12/2026 22:23: Hotion đạt F180 → đủ nền F120 (đối thủ khác SPL). SPL vẫn chỉ dùng dòng 120PH. */
export function fireClass(rating: string | null): "f120" | "above" | "unknown" | "other" {
  if (!rating || !rating.trim()) return "unknown";
  const nums = (rating.match(/\d+/g) ?? []).map(Number);
  if (nums.includes(120)) return "f120";
  if (nums.some((n) => n > 120 && n <= 600)) return "above";
  if (nums.length) return "other";
  return "unknown";
}

/** Dòng chứng từ có được ghép làm giá đối thủ cho SKU không. null = loại hẳn (không dùng điền ô). */
export function lineEligibility(line: Line, comp: Competitor, sku: SkuSpec): { ok: true; f120: boolean } | { ok: false; reason: string } {
  if (line.kavix_sku !== sku.sku) return { ok: false, reason: "khác SKU" };
  if (line.cores !== null && line.cores !== sku.cores) return { ok: false, reason: `số lõi ${line.cores} ≠ ${sku.cores}` };
  if (line.section_mm2 !== null && Math.abs(line.section_mm2 - sku.section_mm2) > 1e-9) return { ok: false, reason: `tiết diện ${line.section_mm2} ≠ ${sku.section_mm2}` };
  if (line.shielded !== null && line.shielded !== sku.shielded) return { ok: false, reason: "khác loại chống nhiễu" };
  if (line.cores === null || line.section_mm2 === null || line.shielded === null) return { ok: false, reason: "chưa xác nhận đủ quy cách (lõi, tiết diện, chống nhiễu)" };
  const fc = fireClass(line.fire_rating);
  if (fc === "other") return { ok: false, reason: `cấp chịu lửa ${line.fire_rating} thấp hơn F120` };
  if (comp === "spl") return fc === "f120" ? { ok: true, f120: true } : { ok: false, reason: "SPL chỉ dùng dòng 120PH" };
  return { ok: true, f120: (fc === "f120" || fc === "above") && line.fire_confirmed };
}

export function ruleAt(rules: Rule[], comp: Competitor, d: string): Rule | null {
  const c = rules.filter((r) => r.competitor === comp && r.effective_from <= d && (!r.effective_to || r.effective_to >= d))
    .sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1));
  return c[0] ?? null;
}

const PLASTIC_SERIES: Record<string, string> = { xlpo: "resin_xlpo", silicone: "resin_silicone", lszh: "resin_lszh", pvc: "resin_pvc", pe: "resin_pe" };
const MAT_VI: Record<string, string> = { copper: "đồng", xlpo: "XLPO", silicone: "silicone", lszh: "LSZH", pvc: "PVC", pe: "PE" };

// ---------------------------------------------------------------- phép tính một dòng
export function computeLine(p: {
  sku: SkuSpec; comp: Competitor; doc: Doc; line: Line; rule: Rule | null; idx: Index[]; calcDate: string; kavix: KavixPrice | null; f120: boolean;
}): Result {
  const { sku, comp, doc, line, rule, idx, calcDate, kavix } = p;
  const missing: string[] = [];
  const assumptions: string[] = [];
  const steps: Step[] = [];
  const used: Record<string, unknown> = {};
  let noBase = false;

  // 1) quy tắc + loại giá
  if (!rule) { missing.push(`Chưa có quy tắc giá bán ${COMPETITOR_NAME[comp]} hiệu lực ngày ${calcDate}`); noBase = true; }
  else if (line.price_kind !== rule.price_kind) {
    missing.push(`Dòng là ${PRICE_KIND_VI[line.price_kind]}, quy tắc ${COMPETITOR_NAME[comp]} cần ${PRICE_KIND_VI[rule.price_kind]}`); noBase = true;
  }

  // 2) chuẩn hóa giá cơ sở → VNĐ/m chưa VAT
  const currency = (line.currency ?? doc.currency ?? "VND").toUpperCase();
  const vatInc = line.vat_included ?? doc.vat_included;
  const vatRate = line.vat_included !== null ? line.vat_rate : doc.vat_rate;
  let perM = 1;
  if (line.price_unit === "roll") perM = line.m_per_roll ? 1 / line.m_per_roll : NaN;
  if (line.price_unit === "km") perM = 1 / 1000;
  if (!Number.isFinite(perM)) { missing.push("Thiếu số mét/cuộn"); noBase = true; }
  let fx = 1;
  if (currency !== "VND") {
    if (line.fx_rate) { fx = line.fx_rate; used.fx = { rate: fx, source: "tỷ giá ghi trên chứng từ" }; }
    else {
      const f = spotAt(idx, FX_SERIES[currency] ?? "", calcDate);
      if (f) { fx = f.value; used.fx = { id: f.id, rate: f.value, as_of: f.as_of, source: f.source }; }
      else { missing.push(`Thiếu tỷ giá ${currency}/VNĐ đến ngày ${calcDate}`); noBase = true; }
    }
  }
  let vatDiv = 1;
  if (vatInc === null) { missing.push("Chưa xác định giá đã gồm hay chưa gồm VAT"); noBase = true; }
  else if (vatInc) {
    if (vatRate === null) { missing.push("Giá gồm VAT nhưng thiếu thuế suất"); noBase = true; }
    else vatDiv = 1 + vatRate;
  }
  const norm = (v: number) => (v * perM * fx) / vatDiv;
  const base_low = noBase ? null : norm(line.raw_price);
  const base_high = noBase ? null : norm(line.raw_price_max ?? line.raw_price);
  steps.push({ label: "Giá ghi trên chứng từ", value: line.raw_price, unit: `${currency}/${line.price_unit === "roll" ? `cuộn ${line.m_per_roll ?? "?"} m` : line.price_unit}`,
    note: (line.raw_price_max ? `khoảng đến ${line.raw_price_max}; ` : "") + (vatInc === null ? "VAT chưa xác định" : vatInc ? `đã gồm VAT ${(vatRate ?? 0) * 100}%` : "chưa gồm VAT") });
  if (currency !== "VND") steps.push({ label: `Tỷ giá ${currency}/VNĐ`, value: noBase && !used.fx ? null : fx });
  if (line.price_unit !== "m") steps.push({ label: "Quy về mét", value: Number.isFinite(perM) ? perM : null, note: line.price_unit === "roll" ? `÷ ${line.m_per_roll} m/cuộn` : "÷ 1.000" });
  if (vatInc) steps.push({ label: "Chia VAT (một lần)", value: vatDiv, note: `÷ ${vatDiv}` });
  steps.push({ label: "Giá cơ sở chuẩn hóa chưa VAT", value: base_low, unit: "VNĐ/m" });

  const pt = rule?.pass_through ?? {};
  let ptUsed = false;

  // 3) Δ đồng
  let d_copper: number | null = null;
  const cu = line.materials.find((m) => m.material === "copper");
  const cuSeries = doc.copper_series ?? rule?.copper_series ?? null;
  const cuMode = doc.copper_mode ?? rule?.copper_mode ?? null;
  if (!cu || !(Number(cu.kg_per_m) > 0)) missing.push("Thiếu định mức đồng (kg/m)");
  else if (!cuSeries || !cuMode) missing.push("Chưa ghi nguồn và kỳ tham chiếu giá đồng");
  else {
    let b: { v: number; ix?: Index; fx?: Index; note: string } | null = null;
    let n: { v: number; ix: Index; fx?: Index; note: string } | null = null;
    if (cuMode === "prev_month_avg") {
      const bb = prevMonthAvg(idx, cuSeries, doc.issued_on);
      const nn = prevMonthAvg(idx, cuSeries, calcDate);
      if (bb) { const c = toVndPerKg(bb.ix, idx, monthEnd(bb.ix.as_of)); if (c) b = { v: c.v, ix: bb.ix, fx: c.fx, note: `bình quân tháng ${bb.ix.as_of.slice(0, 7)}` }; if (!bb.exact) assumptions.push(`Đồng kỳ gốc: thiếu bình quân tháng ${bb.target.slice(0, 7)}, dùng tháng ${bb.ix.as_of.slice(0, 7)}`); }
      if (nn) { const c = toVndPerKg(nn.ix, idx, monthEnd(nn.ix.as_of)); if (c) n = { v: c.v, ix: nn.ix, fx: c.fx, note: `bình quân tháng ${nn.ix.as_of.slice(0, 7)}` }; if (!nn.exact) assumptions.push(`Đồng hiện tại: thiếu bình quân tháng ${nn.target.slice(0, 7)}, dùng tháng ${nn.ix.as_of.slice(0, 7)}`); }
    } else {
      if (cuMode === "stated") {
        if (doc.copper_base_value && doc.copper_base_unit) {
          const fake: Index = { id: "doc", series: cuSeries, period_kind: "day", as_of: doc.issued_on, value: doc.copper_base_value, unit: doc.copper_base_unit, source: "ghi trên chứng từ" };
          const c = toVndPerKg(fake, idx, doc.issued_on);
          if (c) b = { v: c.v, ix: fake, fx: c.fx, note: "giá đồng ghi trên chứng từ" };
        }
      } else {
        const bi = spotAt(idx, cuSeries, doc.issued_on);
        if (bi) { const c = toVndPerKg(bi, idx, bi.as_of); if (c) b = { v: c.v, ix: bi, fx: c.fx, note: `ngày ${bi.as_of}` }; }
      }
      const ni = spotAt(idx, cuSeries, calcDate);
      if (ni) { const c = toVndPerKg(ni, idx, ni.as_of); if (c) n = { v: c.v, ix: ni, fx: c.fx, note: `ngày ${ni.as_of}` }; }
    }
    if (!b) missing.push(`Thiếu giá đồng kỳ gốc (${cuSeries}, ${cuMode === "prev_month_avg" ? "bình quân tháng trước ngày báo giá" : cuMode === "stated" ? "ghi trên chứng từ" : "tại ngày báo giá"}) hoặc tỷ giá quy đổi`);
    if (!n) missing.push(`Thiếu giá đồng hiện tại (${cuSeries}) hoặc tỷ giá quy đổi`);
    if (b && n) {
      const k = pt.copper ?? 1; ptUsed = true;
      d_copper = Number(cu.kg_per_m) * (n.v - b.v) * k;
      used.copper = { series: cuSeries, mode: cuMode, kg_per_m: Number(cu.kg_per_m), base: { vnd_kg: b.v, ...pick(b.ix), fx: pick(b.fx) }, now: { vnd_kg: n.v, ...pick(n.ix), fx: pick(n.fx) }, pass_through: k, norm_source: cu.source ?? null };
      steps.push({ label: "Δ đồng", value: d_copper, unit: "VNĐ/m", note: `${cu.kg_per_m} kg/m × (${round2(n.v)} − ${round2(b.v)}) VNĐ/kg × ${k}; gốc ${b.note}, hiện tại ${n.note}` });
    }
  }
  if (d_copper === null) steps.push({ label: "Δ đồng", value: null, note: "thiếu dữ liệu" });

  // 4) Δ nhựa và vật liệu liên quan (theo cấu tạo từng mã)
  let d_plastic: number | null = null;
  const plastics = line.materials.filter((m) => m.material !== "copper");
  if (!plastics.length) {
    // CEO 14/12/2026 23:29: cần giá ước tính cho mọi cỡ → chưa có định mức nhựa thì coi biến động nhựa = 0, ghi rõ giả định.
    d_plastic = 0;
    assumptions.push("Chưa có định mức nhựa/vật liệu (XLPO, silicone, LSZH...) → coi biến động nhựa = 0 kể từ ngày báo giá");
    steps.push({ label: "Δ nhựa/vật liệu", value: 0, note: "chưa có định mức → giả định 0" });
  } else {
    let sum = 0; let okAll = true; const parts: unknown[] = [];
    for (const m of plastics) {
      const series = m.series || PLASTIC_SERIES[m.material];
      const name = MAT_VI[m.material] ?? m.material;
      if (!(Number(m.kg_per_m) > 0)) { missing.push(`Thiếu định mức ${name} (kg/m)`); okAll = false; continue; }
      if (!series) { missing.push(`Chưa gán chuỗi giá cho vật liệu ${name}`); okAll = false; continue; }
      const bi = spotAt(idx, series, doc.issued_on); const ni = spotAt(idx, series, calcDate);
      const b = bi ? toVndPerKg(bi, idx, bi.as_of) : null; const n = ni ? toVndPerKg(ni, idx, ni.as_of) : null;
      if (!b || !n || !bi || !ni) { missing.push(`Thiếu giá ${name} (${series}) ${!b ? "kỳ gốc" : "hiện tại"}`); okAll = false; continue; }
      const k = pt.plastic ?? 1; ptUsed = true;
      const d = Number(m.kg_per_m) * (n.v - b.v) * k;
      sum += d;
      parts.push({ material: m.material, series, kg_per_m: Number(m.kg_per_m), base: { vnd_kg: b.v, ...pick(bi) }, now: { vnd_kg: n.v, ...pick(ni) }, pass_through: k, norm_source: m.source ?? null });
      steps.push({ label: `Δ ${name}`, value: d, unit: "VNĐ/m", note: `${m.kg_per_m} kg/m × (${round2(n.v)} − ${round2(b.v)}) VNĐ/kg × ${k}; gốc ngày ${bi.as_of}, hiện tại ngày ${ni.as_of}` });
    }
    used.plastic = parts;
    if (okAll) d_plastic = sum;
  }
  if (d_plastic === null) steps.push({ label: "Δ nhựa/vật liệu", value: null, note: "thiếu dữ liệu" });

  // 5) Δ nhiên liệu: chỉ phần cước nhiên liệu có căn cứ
  let d_fuel: number | null = 0;
  if (line.fuel_cost_per_m === null) {
    assumptions.push("Không có căn cứ chi phí nhiên liệu/vận tải trên mét → không điều chỉnh theo giá dầu");
    steps.push({ label: "Δ nhiên liệu", value: 0, note: "không có căn cứ cước nhiên liệu → không điều chỉnh" });
  } else {
    const bi = spotAt(idx, "diesel", doc.issued_on); const ni = spotAt(idx, "diesel", calcDate);
    if (!bi || !ni) { d_fuel = null; missing.push("Thiếu chỉ số giá dầu diesel kỳ gốc hoặc hiện tại"); steps.push({ label: "Δ nhiên liệu", value: null, note: "thiếu dữ liệu" }); }
    else {
      const k = pt.fuel ?? 1; ptUsed = true;
      d_fuel = line.fuel_cost_per_m * (ni.value / bi.value - 1) * k;
      used.fuel = { cost_per_m: line.fuel_cost_per_m, base: pick(bi), now: pick(ni), pass_through: k };
      steps.push({ label: "Δ nhiên liệu", value: d_fuel, unit: "VNĐ/m", note: `${line.fuel_cost_per_m} VNĐ/m × (${ni.value}/${bi.value} − 1) × ${k}` });
    }
  }
  if (ptUsed && rule && !rule.pass_through_confirmed) assumptions.push("Tỷ lệ chuyển biến động vào giá đang là giả định (chưa CEO xác nhận)");

  // 6) nội suy + hệ số thương mại (một lần)
  const known = (d_copper ?? 0) + (d_plastic ?? 0) + (d_fuel ?? 0);
  const interp_low = base_low === null ? null : base_low + known;
  const interp_high = base_high === null ? null : base_high + known;
  const factor = rule ? rule.factors.reduce((s, f) => s * Number(f.k), 1) : null;
  steps.push({ label: "Giá cơ sở nội suy chưa VAT", value: interp_low, unit: "VNĐ/m", note: d_copper === null || d_plastic === null || d_fuel === null ? "chưa gồm phần biến động thiếu dữ liệu" : undefined });
  steps.push({ label: "Hệ số thương mại", value: factor, note: rule ? (rule.factors.length ? rule.factors.map((f) => `${f.label} × ${f.k}`).join("; ") : "không cộng hệ số") : "chưa có quy tắc" });
  let market_low = interp_low !== null && factor !== null ? interp_low * factor : null;
  let market_high = interp_high !== null && factor !== null ? interp_high * factor : null;
  if (market_low !== null && !(market_low > 0)) { missing.push("Kết quả nội suy không dương — kiểm tra dữ liệu"); noBase = true; market_low = market_high = null; }
  steps.push({ label: "Giá bán thị trường nội suy chưa VAT", value: market_low, unit: "VNĐ/m", note: market_high !== market_low && market_high !== null ? `đến ${round2(market_high)}` : undefined });

  const status: Status = noBase || market_low === null ? "no_base" : !p.f120 ? "pending_f120" : missing.length ? "partial" : "ok";
  if (!p.f120 && !noBase) assumptions.push(`${COMPETITOR_NAME[comp]}: chưa có căn cứ chịu lửa F120 cho dòng này — chỉ tham khảo`);

  // 7) chênh lệch chính thức: chỉ khi đã đối chiếu đủ
  const kp = kavix?.price ?? null;
  const official = status === "ok" && kp !== null;
  const dv = (m: number | null) => (official && m !== null ? kp! - m : null);
  const dp = (m: number | null) => (official && m !== null ? ((kp! - m) / m) * 100 : null);

  const inputs = {
    formula: FORMULA_VERSION, sku: sku.sku, competitor: comp,
    doc: { id: doc.id, issued_on: doc.issued_on, valid_until: doc.valid_until, currency: doc.currency, vat_included: doc.vat_included, vat_rate: doc.vat_rate, copper_series: doc.copper_series, copper_mode: doc.copper_mode, copper_base_value: doc.copper_base_value, copper_base_unit: doc.copper_base_unit },
    line: { ...line },
    rule: rule ? { id: rule.id, factors: rule.factors, pass_through: rule.pass_through, price_kind: rule.price_kind, effective_from: rule.effective_from } : null,
    used, kavix: kavix ? { policy_id: kavix.policy_id, version: kavix.version, price: kavix.price } : null, f120: p.f120,
  };
  return {
    status, kavix_sku: sku.sku, competitor: comp, line_id: line.id, doc_id: doc.id, calc_date: calcDate,
    kavix_price: kp, kavix_policy_id: kavix?.policy_id ?? null,
    base_low, base_high, d_copper, d_plastic, d_fuel, interp_low, interp_high, factor, market_low, market_high,
    diff_vnd_low: dv(market_low), diff_vnd_high: dv(market_high), diff_pct_low: dp(market_low), diff_pct_high: dp(market_high),
    missing, assumptions, steps, inputs, inputs_hash: sha256(canonicalJson(inputs)), formula_version: FORMULA_VERSION,
  };
}

const pick = (x?: Index | null) => (x ? { id: x.id, series: x.series, period_kind: x.period_kind, as_of: x.as_of, value: x.value, unit: x.unit, source: x.source } : null);
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Báo giá gốc phù hợp gần nhất của đúng mã: chứng từ đã xác nhận mới nhất (ngày phát hành ≤ ngày tính) có dòng hợp lệ. */
export function pickLatest(sku: SkuSpec, comp: Competitor, docs: Doc[], lines: Line[], calcDate: string): { doc: Doc; lines: { line: Line; f120: boolean }[] } | null {
  const ds = docs.filter((d) => d.competitor === comp && d.issued_on <= calcDate).sort((a, b) => (a.issued_on < b.issued_on ? 1 : a.issued_on > b.issued_on ? -1 : 0));
  for (const d of ds) {
    const ok = lines.filter((l) => l.doc_id === d.id).map((l) => ({ line: l, e: lineEligibility(l, comp, sku) }))
      .filter((x): x is { line: Line; e: { ok: true; f120: boolean } } => x.e.ok).map((x) => ({ line: x.line, f120: x.e.f120 }));
    if (ok.length) return { doc: d, lines: ok };
  }
  return null;
}

/** Hiển thị VNĐ/m: làm tròn đơn vị đồng chỉ ở bước hiển thị. */
export const fmtVndM = (v: number | string | null | undefined) =>
  v === null || v === undefined || v === "" ? "N/A" : new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 }).format(Math.round(Number(v)));
export const fmtPct = (v: number | string | null | undefined) =>
  v === null || v === undefined || v === "" ? "N/A" : `${Number(v) > 0 ? "+" : ""}${new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(Number(v))}%`;

/** Dán bảng từ Excel (TSV hoặc CSV): mỗi dòng "quy cách<TAB>đơn giá[<TAB>số lượng]". Trả dòng nháp để người xem trước và xác nhận. */
export function parsePastedRows(text: string): { spec_text: string; raw_price: number | null; raw_price_text: string; qty: number | null; parsed: ReturnType<typeof parseSpec> }[] {
  return text.split(/\r?\n/).map((r) => r.trim()).filter(Boolean).slice(0, 200).map((r) => {
    const cols = r.includes("\t") ? r.split("\t") : r.split(/;|,(?=\s*\d)/);
    const spec = (cols[0] ?? "").trim();
    const priceText = (cols[1] ?? "").trim();
    return { spec_text: spec, raw_price: parseAmount(priceText), raw_price_text: priceText, qty: parseAmount((cols[2] ?? "").trim()), parsed: parseSpec(spec) };
  }).filter((x) => x.spec_text);
}

/** "19.403" → 19403; "19,403" → 19403; "1.234,56" → 1234.56; "12.5" (USD) → 12.5. Số có đúng 3 chữ số sau dấu chấm/phẩy = phân tách nghìn. */
export function parseAmount(s: string): number | null {
  let v = s.replace(/[^\d.,]/g, "");
  if (!v) return null;
  if (/^[1-9]\d{0,2}([.,]\d{3})+$/.test(v)) v = v.replace(/[.,]/g, "");
  else if (/,\d{1,2}$/.test(v)) v = v.replace(/\./g, "").replace(",", ".");
  else v = v.replace(/,/g, "");
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// ---------------------------------------------------------------- bảng ma trận: nội suy theo tiết diện (CEO 14/12/2026 23:29)
export interface SizePoint { sec: number; v: number }
/** Giá tại tiết diện s theo đường gấp khúc qua các điểm (ngoài khoảng: kéo dài theo đoạn gần nhất). Cần ≥ 2 điểm. */
export function piecewiseAt(pts: SizePoint[], s: number): number | null {
  const p = [...pts].sort((a, b) => a.sec - b.sec);
  if (p.length < 2) return null;
  const exact = p.find((x) => Math.abs(x.sec - s) < 1e-9);
  if (exact) return exact.v;
  let i = p.findIndex((x) => x.sec > s);
  if (i <= 0) i = i === 0 ? 1 : p.length - 1;
  const a = p[i - 1], b = p[i];
  return a.v + ((b.v - a.v) * (s - a.sec)) / (b.sec - a.sec);
}
export interface FilledCell { v: number | null; interp: boolean; how: string }
/** Điền đủ các cỡ cho một hãng: cỡ có báo giá giữ nguyên; thiếu → nội suy tuyến tính theo tiết diện (≥2 cỡ có giá)
 *  hoặc, nếu chỉ có 1 cỡ, theo tỷ lệ giữa các cỡ của đường tham chiếu (ref). Không đủ căn cứ → null. */
export function fillSizes(pts: SizePoint[], sizes: number[], ref: SizePoint[] = [], refName = "tham chiếu"): Map<number, FilledCell> {
  const out = new Map<number, FilledCell>();
  for (const s of sizes) {
    const q = pts.find((x) => Math.abs(x.sec - s) < 1e-9);
    if (q) { out.set(s, { v: q.v, interp: false, how: "báo giá gốc (nội suy theo nguyên liệu)" }); continue; }
    if (pts.length >= 2) { out.set(s, { v: piecewiseAt(pts, s), interp: true, how: `nội suy tuyến tính theo tiết diện từ cỡ ${pts.map((x) => String(x.sec).replace(".", ",")).join(", ")}` }); continue; }
    if (pts.length === 1) {
      const r0 = piecewiseAt(ref, pts[0].sec), r1 = piecewiseAt(ref, s);
      if (r0 && r1) { out.set(s, { v: (pts[0].v * r1) / r0, interp: true, how: `theo tỷ lệ giữa các cỡ của ${refName}, từ cỡ ${String(pts[0].sec).replace(".", ",")}` }); continue; }
    }
    out.set(s, { v: null, interp: false, how: "chưa đủ căn cứ" });
  }
  return out;
}
