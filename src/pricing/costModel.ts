/* Bảng giá theo mô hình Excel CEO duyệt 14/12/2026 ("So sanh gia KAVIX - Hotion - Viet Han - SPL - co va khong chong nhieu - 300km").
   Công thức giữ đúng từng sheet (KAVIX, Vat_tu, Hotion, Hotion_U, SPL, Viet_Han, Tong_hop); số liệu nằm trong tham số (DB), không hardcode.
   Khác Excel duy nhất (CEO 15/12 00:08–00:09): giá đồng của Kavix = LME bình quân tháng trước × tỷ giá bán VCB + phí gia công. */

export const MODEL_VERSION = "cost-model-v1-2026-12-14";
export const SIZES = ["2×0,75", "2×1,0", "2×1,5", "2×2,5"] as const;
export type Shield = "S" | "U";
type Vec = number[]; // 4 cỡ theo SIZES

export interface Anchor { label: string; date: string; lme: number; lldpe: number; brent: number; fx: number | null }
export interface Share { lldpe: number; brent: number; cu: number }
export interface HotCell { kind: "quote" | "reg" | "quote_reg"; usd?: number; sec?: number; anchor: "hot" | "hota"; code?: string }

export interface ModelParams {
  section: Vec; // tiết diện thực 1 lõi BMT (mm²)
  norms: Record<Shield, { cu024: Vec; cu020: Vec; silicone: Vec; lszh: Vec; alpet: Vec; tcca: Vec }>; // kg/km, MES
  loss: number; // hao hụt
  kavix: {
    copper_fee_024: number | null; copper_fee_020: number | null; // đ/kg, phí gia công trên LME
    silicone: number; lszh: number; alpet: number; tcca: number; // đ/kg
    volume_km_month: number; overhead_month: number; depreciation_year: number;
    margin: number; retail_markup: number;
  };
  materials: { lszh_usd_kg: number; silicone: number; alpet: number; tcca: number; share: Record<"lszh" | "silicone" | "alpet" | "tcca", Share> };
  anchors: Record<"vh" | "spl" | "hot" | "hota", Anchor>;
  current_manual: { lldpe: number; brent: number; date: string; note?: string };
  hotion: { markup: number; roll_m: number; S: { points: { sec: number; usd: number }[]; cells: HotCell[] }; U: { points: { sec: number; usd: number }[]; cells: HotCell[] } };
  spl: { S120: (number | null)[]; S30: Vec; U180: Vec };
  vh: { vat: number; markup: number; S15_full_vat: number; U15_full_vat: number };
  sources?: { label: string; value: string; url?: string }[];
}

export interface Market {
  lme: number; lme_date: string; fx: number; fx_date: string; lldpe: number; brent: number;
  /** Kavix: LME bình quân tháng trước (USD/t) và tỷ giá dùng quy đổi. */
  lme_month_avg: number | null; lme_month: string | null;
  /** Chỉ dùng kiểm thử khớp Excel: giá đồng Kavix đ/kg ghi đè (0,24 và 0,20). */
  copper_override?: { c024: number; c020: number };
}

export interface Cell { v: number | null; interp?: boolean; note?: string }
export interface Table {
  shield: Shield;
  rows: { size: string; retail: Cell; oem: Cell; cost: Cell; hotion: Cell; vh: Cell; spl120: Cell; spl30: Cell; spl180: Cell }[];
}
export interface ModelResult {
  S: Table; U: Table;
  kavix_copper: { c024: number | null; c020: number | null; how: string };
  detail: { kavix: Record<Shield, { nvl: Vec; overhead: number; depreciation: number; cost: Vec; oem: (number | null)[]; retail: (number | null)[] }>; delta: Record<string, Vec> };
  warnings: string[];
}

const round10 = (x: number) => Math.round(x / 10) * 10;

export function linreg(pts: { x: number; y: number }[]) {
  const n = pts.length, mx = pts.reduce((s, p) => s + p.x, 0) / n, my = pts.reduce((s, p) => s + p.y, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (const p of pts) { sxy += (p.x - mx) * (p.y - my); sxx += (p.x - mx) ** 2; syy += (p.y - my) ** 2; }
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx, r2: (sxy * sxy) / (sxx * syy) };
}

/** Chỉ số giá vật tư tại mốc ÷ hiện nay (Vat_tu dòng 22–25). */
function idx(sh: Share, a: Anchor, m: Market) {
  return sh.lldpe * a.lldpe / m.lldpe + sh.brent * a.brent / m.brent + sh.cu * a.lme / m.lme + (1 - sh.lldpe - sh.brent - sh.cu);
}

/** Chênh chi phí vật tư (hiện nay − mốc), đ/m (Vat_tu dòng 32–34, 44–47). */
export function materialDelta(p: ModelParams, m: Market, anchor: "vh" | "spl" | "hot" | "hota", shield: Shield): Vec {
  const a = p.anchors[anchor], mt = p.materials, nm = p.norms[shield];
  const plszh = mt.lszh_usd_kg * m.fx;
  const dcu = anchor === "hot" || anchor === "hota" ? (m.lme - a.lme) / 1000 * m.fx : m.lme * m.fx / 1000 - a.lme * (a.fx ?? m.fx) / 1000;
  const iL = idx(mt.share.lszh, a, m), iS = idx(mt.share.silicone, a, m), iA = idx(mt.share.alpet, a, m), iT = idx(mt.share.tcca, a, m);
  // Việt Hàn: cách điện mica/XLPO tính như hạt LSZH/XLPO.
  const sil = anchor === "vh" ? plszh * (1 - iL) : mt.silicone * (1 - iS);
  return [0, 1, 2, 3].map((i) => (1 + p.loss) / 1000 * (
    (nm.cu024[i] + nm.cu020[i]) * dcu + nm.silicone[i] * sil + nm.lszh[i] * plszh * (1 - iL)
    + (shield === "S" ? nm.alpet[i] * mt.alpet * (1 - iA) + nm.tcca[i] * mt.tcca * (1 - iT) : 0)));
}

export function computeModel(p: ModelParams, m: Market): ModelResult {
  const warnings: string[] = [];
  // ---------- Kavix (sheet KAVIX)
  let c024: number | null = null, c020: number | null = null, how: string;
  if (m.copper_override) { c024 = m.copper_override.c024; c020 = m.copper_override.c020; how = "giá đồng nhập tay (kiểm thử)"; }
  else if (m.lme_month_avg == null) { how = "chưa có LME bình quân tháng trước"; warnings.push("Thiếu LME bình quân tháng trước → chưa tính được giá OEM/giá thành Kavix"); }
  else if (p.kavix.copper_fee_024 == null || p.kavix.copper_fee_020 == null) { how = "chưa có phí gia công đồng"; warnings.push("Chưa nhập phí gia công đồng → chưa tính được giá OEM/giá thành Kavix"); }
  else {
    const base = m.lme_month_avg * m.fx / 1000;
    c024 = base + p.kavix.copper_fee_024; c020 = base + p.kavix.copper_fee_020;
    how = `LME bình quân tháng ${(m.lme_month ?? "").slice(5)}/${(m.lme_month ?? "").slice(0, 4)} ${m.lme_month_avg.toLocaleString("vi-VN")} USD/t × ${m.fx.toLocaleString("vi-VN")} + phí gia công`;
  }
  const k = p.kavix;
  const overhead = k.overhead_month / (k.volume_km_month * 1000), depreciation = k.depreciation_year / (k.volume_km_month * 12 * 1000);
  const kav = {} as ModelResult["detail"]["kavix"];
  for (const s of ["S", "U"] as Shield[]) {
    const n = p.norms[s];
    const nvl = [0, 1, 2, 3].map((i) => c024 == null || c020 == null ? NaN
      : (n.cu024[i] * c024 + n.cu020[i] * c020 + n.silicone[i] * k.silicone + n.tcca[i] * k.tcca + n.alpet[i] * k.alpet + n.lszh[i] * k.lszh) * (1 + p.loss) / 1000);
    const cost = nvl.map((x) => x + overhead + depreciation);
    const oem = cost.map((x) => Number.isFinite(x) ? round10(x / (1 - k.margin)) : null);
    kav[s] = { nvl, overhead, depreciation, cost, oem, retail: oem.map((x) => x == null ? null : round10(x * (1 + k.retail_markup))) };
  }
  // ---------- chênh vật tư
  const delta: Record<string, Vec> = {};
  for (const a of ["vh", "spl", "hot", "hota"] as const) for (const s of ["S", "U"] as Shield[]) delta[`${a}_${s}`] = materialDelta(p, m, a, s);
  // ---------- Hotion (EXW USD/cuộn → đ/m theo tỷ giá hiện nay + chênh vật tư) × (1 + 8%)
  const hot = (s: Shield): Cell[] => {
    const h = p.hotion[s], reg = linreg(h.points.map((q) => ({ x: q.sec, y: q.usd })));
    return h.cells.map((c, i) => {
      const usd = c.kind === "quote" ? c.usd! : c.kind === "reg" ? reg.intercept + reg.slope * p.section[i] : c.usd! + reg.slope * (p.section[i] - c.sec!);
      const v = (usd / p.hotion.roll_m * m.fx + delta[`${c.anchor}_${s}`][i]) * (1 + p.hotion.markup);
      return { v, interp: c.kind !== "quote", note: c.kind === "quote" ? `báo giá ${c.code ?? ""} ${p.anchors[c.anchor].label}` : `hồi quy theo tiết diện (R² ${reg.r2.toFixed(4)}), mốc ${p.anchors[c.anchor].label}` };
    });
  };
  const hotS = hot("S"), hotU = hot("U");
  // ---------- SPL: 120 phút thiếu cỡ → hồi quy theo tiết diện các cỡ có báo giá
  const known = p.spl.S120.map((v, i) => ({ x: p.section[i], y: v })).filter((q): q is { x: number; y: number } => q.y != null);
  const r120 = linreg(known);
  const spl120: Cell[] = p.spl.S120.map((v, i) => ({ v: (v ?? r120.intercept + r120.slope * p.section[i]) + delta.spl_S[i], interp: v == null, note: v == null ? `hồi quy 120 phút theo tiết diện (R² ${r120.r2.toFixed(4)})` : undefined }));
  const spl30: Cell[] = p.spl.S30.map((v, i) => ({ v: v + delta.spl_S[i] }));
  const spl180: Cell[] = p.spl.U180.map((v, i) => ({ v: v + delta.spl_U[i] }));
  // ---------- Việt Hàn: chỉ có 2×1,5 → OEM hiện nay × tỷ lệ trung bình (giá thành Kavix, SPL, Hotion) × (1 + 5%)
  const vh = (s: Shield, full: number, splCol: Cell[], hotCol: Cell[]): Cell[] => {
    const oem15 = full / (1 + p.vh.vat) + delta[`vh_${s}`][2];
    const cost = kav[s].cost;
    return [0, 1, 2, 3].map((i) => {
      const parts = [cost[i] / cost[2], splCol[i].v! / splCol[2].v!, hotCol[i].v! / hotCol[2].v!].filter((x) => Number.isFinite(x));
      if (!parts.length) return { v: null };
      const ratio = parts.reduce((a, b) => a + b, 0) / parts.length;
      return { v: oem15 * ratio * (1 + p.vh.markup), interp: i !== 2, note: i !== 2 ? `tỷ lệ so với 2×1,5, trung bình ${parts.length} nguồn` : "báo giá 2×1,5" };
    });
  };
  const vhS = vh("S", p.vh.S15_full_vat, spl120, hotS), vhU = vh("U", p.vh.U15_full_vat, spl180, hotU);
  if (c024 == null) warnings.push("Tỷ lệ cỡ Việt Hàn tạm tính trên 2 nguồn (SPL, Hotion) vì thiếu giá thành Kavix");
  const num = (x: number | null | undefined): Cell => ({ v: x == null || !Number.isFinite(x) ? null : x });
  const table = (s: Shield, h: Cell[], v: Cell[]): Table => ({
    shield: s,
    rows: SIZES.map((size, i) => ({
      size, retail: num(kav[s].retail[i]), oem: num(kav[s].oem[i]), cost: num(kav[s].cost[i]), hotion: h[i], vh: v[i],
      spl120: s === "S" ? spl120[i] : { v: null }, spl30: s === "S" ? spl30[i] : { v: null }, spl180: s === "U" ? spl180[i] : { v: null },
    })),
  });
  return { S: table("S", hotS, vhS), U: table("U", hotU, vhU), kavix_copper: { c024, c020, how }, detail: { kavix: kav, delta }, warnings };
}

/** a so với b: a/b − 1 (như Tong_hop). */
export const vs = (a: number | null | undefined, b: number | null | undefined) => a == null || b == null || !b ? null : a / b - 1;
