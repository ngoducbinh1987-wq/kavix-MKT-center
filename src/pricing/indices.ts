/* Tự cập nhật chỉ số thị trường cho So sánh F120 (CEO 14/12/2026 22:23):
 *  - Tỷ giá: giá BÁN USD của Vietcombank theo ngày (API công khai vietcombank.com.vn).
 *  - Đồng LME: bình quân tháng giá Cash-Settlement (bảng công khai Westmetall), chỉ tháng đã khép.
 *  - Đồng SMM: chưa có nguồn công khai miễn phí (metal.com yêu cầu đăng nhập/trả phí) → không tự lấy; nhập tay có nguồn.
 * Không gọi AI, 0 đ. Lỗi nguồn ngoài không chặn tính toán: thiếu số liệu thì kết quả ghi "thiếu", không thay bằng 0. */
import type { PoolClient } from "pg";
import { prevMonthStart } from "@/pricing/f120";

export const VCB_URL = (d: string) => `https://www.vietcombank.com.vn/api/exchangerates?date=${d}`;
export const WESTMETALL_URL = (y: number) => `https://www.westmetall.com/en/markdaten.php?action=averages&field=LME_Cu_cash&year=${y}`;
export const SRC_VCB = "Vietcombank – tỷ giá bán USD (tự động)";
export const SRC_LME = "LME Copper Cash-Settlement bình quân tháng – Westmetall (tự động)";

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

async function getJson(f: Fetch, url: string): Promise<unknown> {
  const r = await f(url, { signal: AbortSignal.timeout(10_000), headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
async function getText(f: Fetch, url: string): Promise<string> {
  const r = await f(url, { signal: AbortSignal.timeout(10_000) });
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
  const months = [...new Set([...docs, today].map((d) => prevMonthStart(d)))].sort();
  const fxDates = [...new Set([today, ...months.map((m) => monthEnd(m))])].filter((d) => d <= today).sort();
  return { months, fxDates };
}
export function monthEnd(first: string): string {
  const t = new Date(first.slice(0, 7) + "-01T00:00:00Z");
  t.setUTCMonth(t.getUTCMonth() + 1); t.setUTCDate(0);
  return t.toISOString().slice(0, 10);
}

export interface RefreshOut { added: number; errors: string[] }

/** Bổ sung số liệu còn thiếu (không ghi đè số đã có, kể cả số nhập tay). Gọi được nhiều lần (idempotent). */
export async function refreshIndices(c: PoolClient, orgId: string, today: string, f: Fetch = fetch): Promise<RefreshOut> {
  const out: RefreshOut = { added: 0, errors: [] };
  const { months, fxDates } = await neededDates(c, today);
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

  // Tỷ giá bán USD Vietcombank
  for (const d of fxDates.filter((x) => !has("fx_usd_vnd", "day", x))) {
    try {
      const p = parseVcb(await getJson(f, VCB_URL(d)), d);
      if (!p) throw new Error("không có giá bán USD");
      if (!has("fx_usd_vnd", "day", p.as_of))
        out.added += await insertIndex(c, orgId, { series: "fx_usd_vnd", period_kind: "day", as_of: p.as_of, value: p.sell, unit: "VND/USD", source: SRC_VCB, source_url: VCB_URL(d) });
      have.push({ series: "fx_usd_vnd", period_kind: "day", as_of: p.as_of });
    } catch (e) { out.errors.push(`VCB ${d}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200)); }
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
