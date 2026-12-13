/* KMC 4.1 — Commercial Policy Engine (đặc tả §VIII). Giá do CODE tính từ chính sách ĐÃ DUYỆT đang hiệu lực, không do AI.
   - Thiếu giá niêm yết / mâu thuẫn chính sách / thiếu ma trận thẩm quyền → KHÔNG báo giá (ném PricingError, mặc định từ chối).
   - Kết quả ghi lại id + phiên bản chính sách đã dùng: chính sách đổi/hết hiệu lực → DB chặn gửi (quote_guard), phải tính và duyệt lại.
   - AI không bao giờ gọi đường "chiết khấu thêm": extraDiscountPct chỉ do người có thẩm quyền nhập, và luôn qua ma trận phê duyệt. */
import type { PoolClient } from "pg";

export type Segment = "nha_thau" | "dai_ly" | "npp" | "chu_dau_tu" | "tu_van" | "khac";
export const SEGMENTS: Segment[] = ["nha_thau", "dai_ly", "npp", "chu_dau_tu", "tu_van", "khac"];
export const SEGMENT_VI: Record<Segment, string> = {
  nha_thau: "Nhà thầu (PCCC/M&E/ELV)", dai_ly: "Đại lý", npp: "Nhà phân phối", chu_dau_tu: "Chủ đầu tư", tu_van: "Tư vấn thiết kế", khac: "Khác",
};

export interface Policy {
  id: string; code: string; version: number; kind: string; sku: string | null; segment: Segment | null; customer_ref: string | null;
  rules: Record<string, unknown>; effective_from: string; effective_to: string | null; status: string;
}
export interface QuoteLineReq { sku: string; qty: number }
export interface QuoteReq { segment: Segment | null; customerRef?: string | null; lines: QuoteLineReq[]; on: string; extraDiscountPct?: number }
export interface QuoteLine { sku: string; qty: number; unit: string; list_price: number; base_price: number; discount_pct: number; unit_price: number; amount: number; below_min: boolean }
export interface QuoteCalc {
  lines: QuoteLine[]; total: number; max_discount_pct: number; required_role: string; policy_ids: string[];
  terms: { payment?: string; shipping?: string }; valid_until: string | null; notes: string[];
}

export class PricingError extends Error {
  constructor(public code: "MISSING_POLICY" | "CONFLICT" | "NO_AUTHORITY" | "BAD_REQUEST" | "BELOW_MIN", msg: string) { super(msg); }
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const active = (p: Policy, on: string) => p.status === "approved" && p.effective_from <= on && (!p.effective_to || p.effective_to >= on);

/** Chọn đúng MỘT chính sách khớp; hai chính sách cùng phạm vi cùng hiệu lực = mâu thuẫn → từ chối. */
function one(ps: Policy[], what: string): Policy | null {
  if (ps.length > 1) throw new PricingError("CONFLICT", `Mâu thuẫn chính sách: ${what} có ${ps.length} bản cùng hiệu lực (${ps.map((p) => `${p.code} v${p.version}`).join(", ")})`);
  return ps[0] ?? null;
}

/** Tính báo giá (thuần, để kiểm thử). */
export function computeQuote(all: Policy[], req: QuoteReq): QuoteCalc {
  if (!req.lines.length) throw new PricingError("BAD_REQUEST", "Chưa có dòng hàng");
  for (const l of req.lines) if (!(l.qty > 0) || !l.sku) throw new PricingError("BAD_REQUEST", "Dòng hàng thiếu mã hoặc số lượng");
  const ps = all.filter((p) => active(p, req.on));
  const used = new Set<string>();
  const use = (p: Policy | null) => { if (p) used.add(p.id); return p; };
  const of = (kind: string, f: (p: Policy) => boolean = () => true) => ps.filter((p) => p.kind === kind && f(p));
  const notes: string[] = [];
  let maxDisc = 0;
  const lines: QuoteLine[] = req.lines.map((l) => {
    const list = use(one(of("list_price", (p) => p.sku === l.sku), `giá niêm yết ${l.sku}`));
    const listPrice = list ? num(list.rules.price_vnd) : null;
    if (!list || listPrice === null || listPrice <= 0) throw new PricingError("MISSING_POLICY", `Chưa có giá niêm yết đã duyệt cho ${l.sku}`);
    const unit = String(list.rules.unit ?? "m");
    const segP = req.segment ? use(one(of("segment_price", (p) => p.sku === l.sku && p.segment === req.segment), `giá theo đối tượng ${l.sku}`)) : null;
    const special = req.customerRef ? use(one(of("special_customer", (p) => p.customer_ref === req.customerRef && (!p.sku || p.sku === l.sku)), `giá khách đặc biệt ${l.sku}`)) : null;
    let base = num(special?.rules.price_vnd) ?? num(segP?.rules.price_vnd) ?? listPrice;
    // Chiết khấu cộng dồn từ các chính sách áp dụng (mỗi loại tối đa một bản).
    let d = 0;
    const tier = use(one(of("volume_tier", (p) => p.sku === l.sku || (!p.sku && (!p.segment || p.segment === req.segment))), `bậc số lượng ${l.sku}`));
    if (tier) {
      const tiers = (Array.isArray(tier.rules.tiers) ? tier.rules.tiers : []) as { min_qty: number; discount_pct: number }[];
      const hit = tiers.filter((t) => l.qty >= t.min_qty).sort((a, b) => b.min_qty - a.min_qty)[0];
      if (hit) d += hit.discount_pct;
    }
    if (req.segment) {
      const disc = use(one(of("discount", (p) => p.segment === req.segment && (!p.sku || p.sku === l.sku)), `chiết khấu ${req.segment}`));
      if (disc) d += num(disc.rules.discount_pct) ?? 0;
      if (req.segment === "dai_ly" || req.segment === "npp") {
        const dl = use(one(of("dealer", (p) => p.segment === req.segment && (!p.sku || p.sku === l.sku)), `chính sách ${req.segment}`));
        if (dl) d += num(dl.rules.discount_pct) ?? 0;
      }
    }
    const promo = use(one(of("promotion", (p) => (!p.sku || p.sku === l.sku) && (!p.segment || p.segment === req.segment)), `khuyến mại ${l.sku}`));
    if (promo) d += num(promo.rules.discount_pct) ?? 0;
    if (special && num(special.rules.discount_pct) !== null) d += num(special.rules.discount_pct)!;
    if (req.extraDiscountPct) { d += req.extraDiscountPct; notes.push(`Chiết khấu thêm ${req.extraDiscountPct}% do người có thẩm quyền nhập`); }
    if (d < 0 || d >= 100) throw new PricingError("BAD_REQUEST", `Chiết khấu ${d}% không hợp lệ`);
    const unitPrice = Math.round(base * (1 - d / 100));
    base = Math.round(base);
    const min = use(one(of("min_price", (p) => p.sku === l.sku), `giá tối thiểu ${l.sku}`));
    const minV = min ? num(min.rules.price_vnd) : null;
    const below = minV !== null && unitPrice < minV;
    if (below) notes.push(`${l.sku}: đơn giá ${unitPrice} thấp hơn giá tối thiểu — cần cấp cao nhất duyệt`);
    // Chiết khấu so với giá niêm yết (dùng cho ma trận thẩm quyền).
    maxDisc = Math.max(maxDisc, Math.round((1 - unitPrice / listPrice) * 1000) / 10);
    return { sku: l.sku, qty: l.qty, unit, list_price: listPrice, base_price: base, discount_pct: d, unit_price: unitPrice, amount: unitPrice * l.qty, below_min: below };
  });
  const matrix = use(one(of("authority_matrix"), "ma trận thẩm quyền"));
  if (!matrix) throw new PricingError("NO_AUTHORITY", "Chưa có ma trận thẩm quyền phê duyệt đã duyệt");
  const levels = ((Array.isArray(matrix.rules.levels) ? matrix.rules.levels : []) as { max_discount_pct: number; approver_role: string }[])
    .sort((a, b) => a.max_discount_pct - b.max_discount_pct);
  const top = String(matrix.rules.top_role ?? "ceo");
  const lvl = levels.find((x) => maxDisc <= x.max_discount_pct);
  const required = lines.some((x) => x.below_min) ? top : lvl?.approver_role ?? top;
  const pay = use(one(of("payment_terms", (p) => !p.segment || p.segment === req.segment), "điều kiện thanh toán"));
  const ship = use(one(of("shipping", (p) => !p.segment || p.segment === req.segment), "chính sách vận chuyển"));
  // Hạn báo giá: ngắn nhất giữa số ngày chính sách cho phép và ngày hết hiệu lực của mọi chính sách đã dùng.
  const usedPs = ps.filter((p) => used.has(p.id));
  const days = num(matrix.rules.quote_valid_days) ?? 7;
  const d0 = new Date(req.on + "T00:00:00Z"); d0.setUTCDate(d0.getUTCDate() + days);
  const ends = [d0.toISOString().slice(0, 10), ...usedPs.map((p) => p.effective_to).filter((x): x is string => !!x)].sort();
  return {
    lines, total: lines.reduce((s, x) => s + x.amount, 0), max_discount_pct: maxDisc, required_role: required,
    policy_ids: [...used], terms: { payment: pay ? String(pay.rules.text ?? "") : undefined, shipping: ship ? String(ship.rules.text ?? "") : undefined },
    valid_until: ends[0] ?? null, notes,
  };
}

export async function loadPolicies(c: PoolClient): Promise<Policy[]> {
  return (await c.query(
    `select id, code, version, kind, sku, segment, customer_ref, rules, to_char(effective_from,'YYYY-MM-DD') effective_from,
            to_char(effective_to,'YYYY-MM-DD') effective_to, status from kmc.price_policies where status = 'approved'`)).rows as Policy[];
}

export const todayVN = (d = new Date()) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
