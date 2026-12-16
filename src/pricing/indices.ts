/* Tự cập nhật chỉ số thị trường cho So sánh F120 (CEO 14/12/2026 22:23):
 *  - Tỷ giá: giá BÁN USD của Vietcombank theo ngày (API công khai vietcombank.com.vn).
 *  - Đồng LME: bình quân tháng giá Cash-Settlement (bảng công khai Westmetall), chỉ tháng đã khép.
 *  - Đồng LME giao ngay (Cash-Settlement theo ngày, bảng Westmetall) — Hotion (CEO 14/12/2026 22:42).
 *  - Đồng SMM: chưa có nguồn công khai miễn phí (metal.com yêu cầu đăng nhập/trả phí) → không tự lấy; nhập tay có nguồn.
 *  - Dầu Brent: giá giao ngay Brent Europe theo ngày (FRED/EIA, CSV công khai) — CEO 15/12/2026 00:31.
 *  - LLDPE Trung Quốc: giá thanh toán hợp đồng LLDPE chính Sàn Đại Liên (DCE, mã L) theo ngày (Sina Finance công khai) — CEO 15/12/2026 00:31.
 * Không gọi AI, 0 đ. Lỗi nguồn ngoài không chặn tính toán: thiếu số liệu thì kết quả ghi "thiếu", không thay bằng 0. */
import type { PoolClient } from "pg";
import { prevMonthStart } from "@/pricing/f120";

export const VCB_URL = (d: string) => `https://www.vietcombank.com.vn/api/exchangerates?date=${d}`;
export const WESTMETALL_URL = (y: number) => `https://www.westmetall.com/en/markdaten.php?action=averages&field=LME_Cu_cash&year=${y}`;
export const WESTMETALL_DAILY_URL = (y: number) => `https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Cu_cash&year=${y}`;
export const SRC_LME_DAY = "LME Copper Cash-Settlement theo ngày – Westmetall (tự động)";
export const SRC_VCB = "Vietcombank – tỷ giá bán USD (tự động)";
export const SRC_LME = "LME Copper Cash-Settlement bình quân tháng – Westmetall (tự động)";
export const FRED_BRENT_URL = (from: string) => `https://fred.stlouisfed.org/graph/fredgraph.csv?id=DCOILBRENTEU&cosd=${from}`;
export const SINA_LLDPE_URL = "https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_L0=/InnerFuturesNewService.getDailyKLine?symbol=L0";
export const SINA_BRENT_URL = "https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_OIL=/GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=OIL";
export const YAHOO_BRENT_URL = "https://query1.finance.yahoo.com/v8/finance/chart/BZ=F?range=1y&interval=1d";
export const STOOQ_BRENT_URL = "https://stooq.com/q/d/l/?s=cb.f&i=d";
export const SRC_BRENT = "Dầu Brent theo ngày – Sina Finance (ICE Brent hợp đồng chính, giá đóng cửa); dự phòng FRED/EIA giao ngay (tự động)";
export const SRC_LLDPE = "LLDPE Sàn Đại Liên (DCE, hợp đồng chính L0), giá thanh toán theo ngày – Sina Finance (tự động)";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Đọc giá bán USD từ JSON Vietcombank. Trả ngày công bố thật (có thể là ngày làm việc trước đó). */
export function parseVcb(body: unknown, asked: string): { as_of: string; sell: number } | null {
  const b = body as { Date?: string; Data?: { currencyCode?: string; sell?: string | number }[] } | null;
  const usd = b?.Data?.find((x) => String(x.currencyCode).toUpperCase() === "USD");
  if (!usd) return null;
  const sell = Number(String(usd.sell ?? "").replace(/,/g, ""));
  if (!(sell > 1000 && sell < 1_000_000)) return null;
  const d = typeof b?.Date === "string" && /^\d{4}-\d{2}-\d{2}/.test(b.Date) ? b.Date.slice(0, 10) : asked;
  return { as_of: d > asked ? asked : d, sell };
}

/** Đọc bảng bình quân tháng Westmetall (HTML). Chỉ lấy tháng đã khép (< tháng hiện tại). */
export function parseWestmetallAverages(html: string, year: number, today: string): { month: string; value: number }[] {
  const out: { month: string; value: number }[] = [];
  const curMonth = today.slice(0, 7) + "-01";
  for (const tr of html.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const cells = (tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) ?? []).map((c) => c.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim());
    if (cells.length < 2) continue;
    const mi = MONTHS.indexOf(cells[0].toLowerCase());
    if (mi < 0) continue;
    const value = Number(cells[1].replace(/,/g, ""));
    if (!(value > 1000 && value < 100_000)) continue;
    const month = `${year}-${String(mi + 1).padStart(2, "0")}-01`;
    if (month >= curMonth) continue;
    out.push({ month, value });
  }
  return out;
}

/** Đọc bảng giá ngày Westmetall: dòng "11. December 2026 | 12,007.00 | ...". */
export function parseWestmetallDaily(html: string): { date: string; value: number }[] {
  const out: { date: string; value: number }[] = [];
  for (const tr of html.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const cells = (tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) ?? []).map((c) => c.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim());
    if (cells.length < 2) continue;
    const m = /^(\d{1,2})\.\s*([A-Za-z]+)\s+(\d{4})$/.exec(cells[0]);
    if (!m) continue;
    const mi = MONTHS.indexOf(m[2].toLowerCase());
    const value = Number(cells[1].replace(/,/g, ""));
    if (mi < 0 || !(value > 1000 && value < 100_000)) continue;
    out.push({ date: `${m[3]}-${String(mi + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`, value });
  }
  return out;
}

/** FRED CSV "observation_date,DCOILBRENTEU" / "2026-12-08,101.36" ("." = không có số). */
export function parseFredCsv(text: string): { date: string; value: number }[] {
  const out: { date: string; value: number }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^(\d{4}-\d{2}-\d{2}),([0-9.]+)$/.exec(line.trim());
    if (!m) continue;
    const v = Number(m[2]);
    if (v > 5 && v < 500) out.push({ date: m[1], value: v });
  }
  return out;
}
/** Yahoo chart JSON: timestamp[] + indicators.quote[0].close[] (giờ UTC của phiên). */
export function parseYahooChart(j: unknown): { date: string; value: number }[] {
  const r = (j as { chart?: { result?: { timestamp?: number[]; indicators?: { quote?: { close?: (number | null)[] }[] } }[] } })?.chart?.result?.[0];
  const ts = r?.timestamp ?? [], cl = r?.indicators?.quote?.[0]?.close ?? [];
  const out: { date: string; value: number }[] = [];
  ts.forEach((t, i) => { const v = cl[i]; if (typeof v === "number" && v > 5 && v < 500) out.push({ date: new Date(t * 1000).toISOString().slice(0, 10), value: Math.round(v * 100) / 100 }); });
  return out;
}
/** Stooq CSV: Date,Open,High,Low,Close,Volume. */
export function parseStooqCsv(text: string): { date: string; value: number }[] {
  const out: { date: string; value: number }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const c = line.trim().split(",");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c[0] ?? "")) continue;
    const v = Number(c[4]);
    if (v > 5 && v < 500) out.push({ date: c[0], value: v });
  }
  return out;
}
/** Sina JSONP hàng hóa quốc tế: var _OIL=([{"date":"2026-12-12","open":"..","close":"61.20",...},...]); lấy giá đóng cửa. */
export function parseSinaGlobal(text: string): { date: string; value: number }[] {
  const out: { date: string; value: number }[] = [];
  for (const m of text.matchAll(/\{[^{}]*"date":"(\d{4}-\d{2}-\d{2})"[^{}]*\}/g)) {
    const v = Number(/"close":"?([0-9.]+)"?/.exec(m[0])?.[1] ?? NaN);
    if (v > 5 && v < 500) out.push({ date: m[1], value: v });
  }
  return out;
}
/** Sina JSONP: var _L0=([{"d":"2026-12-11","o":..,"c":"7120.000",..,"s":"7105.00"},...]); lấy giá thanh toán s (thiếu thì giá đóng cửa c). */
export function parseSinaKline(text: string): { date: string; value: number }[] {
  const out: { date: string; value: number }[] = [];
  for (const m of text.matchAll(/\{[^{}]*"d":"(\d{4}-\d{2}-\d{2})"[^{}]*\}/g)) {
    const o = m[0];
    const pick = (k: string) => Number(new RegExp(`"${k}":"?([0-9.]+)"?`).exec(o)?.[1] ?? NaN);
    const v = pick("s") > 0 ? pick("s") : pick("c");
    if (v > 1000 && v < 50_000) out.push({ date: m[1], value: v });
  }
  return out;
}

async function getJson(f: Fetch, url: string): Promise<unknown> {
  const r = await f(url, { signal: AbortSignal.timeout(10_000), headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (compatible; KMC-pricing/1.0)" } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
async function getText(f: Fetch, url: string, headers: Record<string, string> = {}, ms = 15_000): Promise<string> {
  const r = await f(url, { signal: AbortSignal.timeout(ms), headers: { "user-agent": "Mozilla/5.0 (compatible; KMC-pricing/1.0)", ...headers } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

async function insertIndex(c: PoolClient, orgId: string, a: { series: string; period_kind: "day" | "month_avg"; as_of: string; value: number; unit: string; source: string; source_url: string }) {
  const r = await c.query(
    `insert into kmc.market_indices (org_id, series, period_kind, as_of, value, unit, source, source_url, note)
     select $1,$2,$3,$4,$5,$6,$7,$8,'tự động'
      where not exists (select 1 from kmc.market_indices where series = $2 and period_kind = $3 and as_of = $4 and status = 'active')`,
    [orgId, a.series, a.period_kind, a.as_of, a.value, a.unit, a.source, a.source_url]);
  return r.rowCount ?? 0;
}

/** Các tháng/ngày cần có số liệu: tháng trước ngày báo giá của mọi chứng từ còn hiệu lực + tháng trước hôm nay; tỷ giá hôm nay và cuối các tháng đó. */
export async function neededDates(c: PoolClient, today: string) {
  const docs = (await c.query("select distinct to_char(issued_on,'YYYY-MM-DD') d from kmc.competitor_docs where status <> 'void'")).rows.map((r) => r.d as string);
  docs.push(...await modelAnchorDates(c));
  const months = [...new Set([...docs, today].map((d) => prevMonthStart(d)))].sort();
  const spotDates = [...new Set([...docs, today])].filter((d) => d <= today).sort();
  const fxDates = [...new Set([...spotDates, ...months.map((m) => monthEnd(m))])].filter((d) => d <= today).sort();
  return { months, fxDates, spotDates };
}
/** Ngày mốc báo giá trong Bảng so sánh (tham số mới nhất) — cần LME/LLDPE/Brent/tỷ giá tại các ngày này. */
export async function modelAnchorDates(c: PoolClient): Promise<string[]> {
  const r = (await c.query("select params->'anchors' a from kmc.pricing_model_params order by version desc limit 1")).rows[0];
  return r?.a ? Object.values(r.a as Record<string, { date?: string }>).map((x) => x.date).filter((d): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
}
export function monthEnd(first: string): string {
  const t = new Date(first.slice(0, 7) + "-01T00:00:00Z");
  t.setUTCMonth(t.getUTCMonth() + 1); t.setUTCDate(0);
  return t.toISOString().slice(0, 10);
}

const addDaysIso = (d: string, n: number) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

export interface RefreshOut { added: number; errors: string[] }

/** Bổ sung số liệu còn thiếu (không ghi đè số đã có, kể cả số nhập tay). Gọi được nhiều lần (idempotent). */
export async function refreshIndices(c: PoolClient, orgId: string, today: string, f: Fetch = fetch): Promise<RefreshOut> {
  const out: RefreshOut = { added: 0, errors: [] };
  const { months, fxDates, spotDates } = await neededDates(c, today);
  const have = (await c.query(
    "select series, period_kind, to_char(as_of,'YYYY-MM-DD') as_of from kmc.market_indices where status = 'active' and series in ('fx_usd_vnd','copper_lme')")).rows as { series: string; period_kind: string; as_of: string }[];
  const has = (s: string, k: string, d: string) => have.some((h) => h.series === s && h.period_kind === k && h.as_of === d);

  // Đồng LME bình quân tháng (chỉ tháng đã khép)
  const needM = months.filter((m) => !has("copper_lme", "month_avg", m) && m < today.slice(0, 7) + "-01");
  for (const y of [...new Set(needM.map((m) => Number(m.slice(0, 4))))]) {
    try {
      const rows = parseWestmetallAverages(await getText(f, WESTMETALL_URL(y)), y, today);
      if (!rows.length) throw new Error("không đọc được bảng");
      for (const r of rows.filter((x) => needM.includes(x.month)))
        out.added += await insertIndex(c, orgId, { series: "copper_lme", period_kind: "month_avg", as_of: r.month, value: r.value, unit: "USD/t", source: SRC_LME, source_url: WESTMETALL_URL(y) });
    } catch (e) { out.errors.push(`LME ${y}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200)); }
  }

  // Đồng LME giao ngay: phiên gần nhất ≤ mỗi ngày cần (ngày báo giá, hôm nay)
  const haveDay = (d: string) => have.some((h) => h.series === "copper_lme" && h.period_kind === "day" && h.as_of <= d && h.as_of >= addDaysIso(d, -6));
  const lmeDays: string[] = [];
  const needD = spotDates.filter((d) => !haveDay(d) || d === today);
  for (const y of [...new Set(needD.map((d) => Number(d.slice(0, 4))))]) {
    try {
      const rows = parseWestmetallDaily(await getText(f, WESTMETALL_DAILY_URL(y)));
      if (!rows.length) throw new Error("không đọc được bảng ngày");
      for (const d of needD.filter((x) => Number(x.slice(0, 4)) === y)) {
        const r = rows.filter((x) => x.date <= d).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
        if (!r) continue;
        if (!has("copper_lme", "day", r.date))
          out.added += await insertIndex(c, orgId, { series: "copper_lme", period_kind: "day", as_of: r.date, value: r.value, unit: "USD/t", source: SRC_LME_DAY, source_url: WESTMETALL_DAILY_URL(y) });
        have.push({ series: "copper_lme", period_kind: "day", as_of: r.date });
        lmeDays.push(r.date);
      }
    } catch (e) { out.errors.push(`LME ngày ${y}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200)); }
  }

  // Tỷ giá bán USD Vietcombank
  // tỷ giá cùng ngày với giá đồng ngày (đổi USD/t → VNĐ/kg)
  for (const d of [...new Set([...fxDates, ...lmeDays])].sort().filter((x) => !has("fx_usd_vnd", "day", x))) {
    try {
      const p = parseVcb(await getJson(f, VCB_URL(d)), d);
      if (!p) throw new Error("không có giá bán USD");
      if (!has("fx_usd_vnd", "day", p.as_of))
        out.added += await insertIndex(c, orgId, { series: "fx_usd_vnd", period_kind: "day", as_of: p.as_of, value: p.sell, unit: "VND/USD", source: SRC_VCB, source_url: VCB_URL(d) });
      have.push({ series: "fx_usd_vnd", period_kind: "day", as_of: p.as_of });
    } catch (e) { out.errors.push(`VCB ${d}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200)); }
  }
  // Brent + LLDPE: phiên gần nhất <= mỗi ngày cần (mốc báo giá, hôm nay)
  const from = addDaysIso(spotDates[0] ?? today, -14);
  type Src = { name: string; url: string; load: () => Promise<{ date: string; value: number }[]> };
  const SINA_REF = { referer: "https://finance.sina.com.cn/" };
  // Nhiều nguồn, thử lần lượt: máy chủ Vercel (sin1) lấy FRED báo "fetch failed", Sina hay quá thời gian (15/12/2026).
  const daySeries: { series: string; unit: string; source: string; srcs: Src[] }[] = [
    { series: "brent", unit: "USD/bbl", source: SRC_BRENT, srcs: [
      { name: "Sina", url: SINA_BRENT_URL, load: async () => parseSinaGlobal(await getText(f, SINA_BRENT_URL, SINA_REF, 20_000)) },
      { name: "Yahoo", url: YAHOO_BRENT_URL, load: async () => parseYahooChart(await getJson(f, YAHOO_BRENT_URL)) },
      { name: "Stooq", url: STOOQ_BRENT_URL, load: async () => parseStooqCsv(await getText(f, STOOQ_BRENT_URL, { accept: "text/csv" })) },
      { name: "FRED", url: FRED_BRENT_URL(from), load: async () => parseFredCsv(await getText(f, FRED_BRENT_URL(from), { accept: "text/csv" })) },
    ] },
    { series: "lldpe_dce", unit: "CNY/t", source: SRC_LLDPE, srcs: [
      { name: "Sina", url: SINA_LLDPE_URL, load: async () => parseSinaKline(await getText(f, SINA_LLDPE_URL, SINA_REF, 20_000)) },
      { name: "Sina (lần 2)", url: SINA_LLDPE_URL, load: async () => parseSinaKline(await getText(f, SINA_LLDPE_URL, SINA_REF, 20_000)) },
    ] },
  ];
  const haveS = (await c.query("select series, to_char(as_of,'YYYY-MM-DD') as_of from kmc.market_indices where status = 'active' and series in ('brent','lldpe_dce')")).rows as { series: string; as_of: string }[];
  for (const ds of daySeries) {
    const need = spotDates.filter((d) => d === today || !haveS.some((h) => h.series === ds.series && h.as_of <= d && h.as_of >= addDaysIso(d, -10)));
    if (!need.length) continue;
    const fails: string[] = [];
    let rows: { date: string; value: number }[] = [], used: Src | null = null;
    for (const src of ds.srcs) {
      try { rows = await src.load(); if (rows.length) { used = src; break; } fails.push(`${src.name}: không có dữ liệu`); }
      catch (e) { fails.push(`${src.name}: ${e instanceof Error ? e.message : String(e)}`); }
    }
    try {
      if (!used) throw new Error(fails.join("; "));
      for (const d of need) {
        const r = rows.filter((x) => x.date <= d && x.date >= addDaysIso(d, -10)).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
        if (!r || haveS.some((h) => h.series === ds.series && h.as_of === r.date)) continue;
        out.added += await insertIndex(c, orgId, { series: ds.series, period_kind: "day", as_of: r.date, value: r.value, unit: ds.unit, source: `${ds.source} [${used.name}]`, source_url: used.url });
        haveS.push({ series: ds.series, as_of: r.date });
      }
    } catch (e) { out.errors.push(`${ds.series}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200)); }
  }
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1, kmc.current_actor(), 'pricing_f120.indices', 'market_indices', null, $2)",
    [orgId, JSON.stringify(out)]);
  return out;
}

/** Lịch: tối đa 1 lần/giờ (phút 7), chỉ khi hôm nay chưa có tỷ giá tự động nào được ghi. */
export async function indicesDue(c: PoolClient, now = new Date()): Promise<string | null> {
  if (now.getUTCMinutes() !== 7) return null;
  const today = new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
  const done = (await c.query(
    "select 1 from kmc.audit_logs where action = 'pricing_f120.indices' and created_at > now() - interval '20 hours' and (detail->>'errors') = '[]' limit 1")).rowCount;
  return done ? null : today;
}
