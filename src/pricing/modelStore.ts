/* Bảng giá theo mô hình Excel CEO duyệt — lưu tham số (phiên bản), tính tuần/thủ công, đọc kết quả. RLS: chỉ ID có quyền 'intel'. */
import type { PoolClient } from "pg";
import { AppError } from "@/lib/util";
import { computeModel, MODEL_VERSION, SIZES, type ModelParams, type Market, type ModelResult, type Shield } from "./costModel";
import { spotAt, prevMonthAvg, weekStartOf, type Index } from "./f120";
import { scheduleDue, f120Scope, kavixPriceAt, createKavixDraft, setKavixStatus, KAVIX_CHANNEL, type Viewer } from "./store";

export interface ParamsRow { id: string; version: number; params: ModelParams; note: string; created_by: string; created_at: string }
export interface RunRow { id: string; params_id: string; version: number; week_start: string; calc_date: string; trigger: string; status: string; market: MarketX; result: ModelResult; errors: string[]; started_by: string; created_at: string }

export async function latestParams(c: PoolClient): Promise<ParamsRow | null> {
  return (await c.query(`select id, version, params, note, created_by, created_at from kmc.pricing_model_params order by version desc limit 1`)).rows[0] ?? null;
}

export async function saveParams(c: PoolClient, orgId: string, params: ModelParams, note: string): Promise<ParamsRow> {
  const v = ((await c.query(`select coalesce(max(version),0)::int v from kmc.pricing_model_params`)).rows[0].v as number) + 1;
  return (await c.query(`insert into kmc.pricing_model_params (org_id, version, params, note) values ($1,$2,$3,$4) returning id, version, params, note, created_by, created_at`,
    [orgId, v, JSON.stringify(params), note])).rows[0];
}

export interface AnchorUsed { key: string; label: string; date: string; lme: number; lldpe: number; lldpe_date: string | null; brent: number; brent_date: string | null; fx: number | null; fx_date: string | null }
export type MarketX = Market & { lldpe_date: string | null; brent_date: string | null; anchors_used: AnchorUsed[] };
const near = (idx: Index[], series: string, d: string, maxDays = 10) => {
  const x = spotAt(idx, series, d);
  return x && (Date.parse(d) - Date.parse(x.as_of)) / 86_400_000 <= maxDays ? x : null;
};

/** Thị trường tại ngày tính (CEO 15/12/2026): LME giao ngay, tỷ giá bán VCB, LLDPE (DCE) và Brent (FRED) tự cập nhật theo ngày;
 *  mốc báo giá đối thủ lấy LLDPE/Brent/tỷ giá CÙNG NGUỒN tại ngày mốc (tỷ lệ so sánh nhất quán). Thiếu số tự động → dùng số trong file Excel + ghi lưu ý. */
export async function marketAt(c: PoolClient, p: ModelParams, calcDate: string): Promise<{ m: MarketX | null; p: ModelParams; errors: string[] }> {
  const idx = (await c.query(`select id, series, period_kind, to_char(as_of,'YYYY-MM-DD') as_of, value::float8 value, unit, source from kmc.market_indices
                              where status = 'active' and as_of <= $1`, [calcDate])).rows as Index[];
  const errors: string[] = [];
  const lme = spotAt(idx, "copper_lme", calcDate), fx = spotAt(idx, "fx_usd_vnd", calcDate), avg = prevMonthAvg(idx, "copper_lme", calcDate);
  const ll = near(idx, "lldpe_dce", calcDate), br = near(idx, "brent", calcDate);
  if (!lme) errors.push("Thiếu giá đồng LME giao ngay");
  if (!fx) errors.push("Thiếu tỷ giá bán USD Vietcombank");
  if (!avg) errors.push("Thiếu LME bình quân tháng trước");
  else if (!avg.exact) errors.push(`LME bình quân tháng ${avg.target.slice(0, 7)} chưa có, tạm dùng tháng ${avg.ix.as_of.slice(0, 7)}`);
  const auto = !!(ll && br);
  if (!auto) errors.push("Chưa lấy được LLDPE/Brent tự động → tạm dùng số trong file Excel đã duyệt");
  const anchors = structuredClone(p.anchors);
  const used: AnchorUsed[] = [];
  for (const [k, a] of Object.entries(anchors) as [keyof ModelParams["anchors"], ModelParams["anchors"]["vh"]][]) {
    const al = auto ? near(idx, "lldpe_dce", a.date) : null, ab = auto ? near(idx, "brent", a.date) : null;
    const af = a.fx != null ? near(idx, "fx_usd_vnd", a.date, 5) : null;
    if (auto && (!al || !ab)) errors.push(`Thiếu LLDPE/Brent tự động tại mốc ${a.label} → dùng số file Excel`);
    if (al && ab) { a.lldpe = al.value; a.brent = ab.value; }
    if (af) a.fx = af.value;
    used.push({ key: k, label: a.label, date: a.date, lme: a.lme, lldpe: a.lldpe, lldpe_date: al && ab ? al.as_of : null, brent: a.brent, brent_date: al && ab ? ab.as_of : null, fx: a.fx, fx_date: af?.as_of ?? null });
  }
  if (!lme || !fx) return { m: null, p, errors };
  const p2: ModelParams = { ...p, anchors };
  return {
    p: p2,
    m: { lme: lme.value, lme_date: lme.as_of, fx: fx.value, fx_date: fx.as_of,
         lldpe: auto ? ll!.value : p.current_manual.lldpe, brent: auto ? br!.value : p.current_manual.brent,
         lldpe_date: auto ? ll!.as_of : p.current_manual.date, brent_date: auto ? br!.as_of : p.current_manual.date,
         lme_month_avg: avg?.ix.value ?? null, lme_month: avg ? avg.ix.as_of.slice(0, 7) : null, anchors_used: used },
    errors,
  };
}

export async function runModel(c: PoolClient, orgId: string, trigger: "schedule" | "manual" | "params", calcDate: string): Promise<RunRow> {
  const pr = await latestParams(c);
  if (!pr) throw new AppError("NO_MODEL", "Chưa có tham số mô hình giá", 409);
  const { m, p, errors } = await marketAt(c, pr.params, calcDate);
  let result: ModelResult | Record<string, never> = {}, status: "ok" | "partial" | "failed" = "failed";
  if (m) {
    const r = computeModel(p, m);
    result = r; errors.push(...r.warnings);
    status = errors.length ? "partial" : "ok";
  }
  const row = (await c.query(
    `insert into kmc.pricing_model_runs (org_id, params_id, week_start, calc_date, trigger, status, market, result, errors)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [orgId, pr.id, weekStartOf(calcDate), calcDate, trigger, status, JSON.stringify({ ...(m ?? {}), model: MODEL_VERSION }), JSON.stringify(result), JSON.stringify(errors)])).rows[0];
  return (await latestRun(c, row.id))!;
}

export async function latestRun(c: PoolClient, id?: string): Promise<RunRow | null> {
  return (await c.query(
    `select r.id, r.params_id, p.version, to_char(r.week_start,'YYYY-MM-DD') week_start, to_char(r.calc_date,'YYYY-MM-DD') calc_date, r.trigger, r.status, r.market, r.result, r.errors, r.started_by, r.created_at
       from kmc.pricing_model_runs r join kmc.pricing_model_params p on p.id = r.params_id
      where ($1::uuid is null or r.id = $1) and r.status <> 'failed' order by r.created_at desc limit 1`, [id ?? null])).rows[0] ?? null;
}

/** Thứ Hai 08:00 giờ VN (cùng lịch So sánh F120): tính lại 1 lần/tuần nếu tuần này chưa có kết quả. */
export async function modelWeeklyRun(c: PoolClient, orgId: string, now = new Date()): Promise<RunRow | null> {
  const s = scheduleDue(now);
  if (!s.due) return null;
  if (!(await latestParams(c))) return null;
  const done = (await c.query(`select 1 from kmc.pricing_model_runs where week_start = $1 and trigger = 'schedule'
                                and (status <> 'failed' or created_at > now() - interval '1 hour') limit 1`, [s.week])).rowCount; // lỗi: thử lại tối đa 1 lần/giờ
  if (done) return null;
  return runModel(c, orgId, "schedule", s.today);
}

// ---------------------------------------------------------------- đồng bộ giá Kavix với cột KAVIX bán lẻ (CEO 15/12/2026 00:29)
export interface SyncRow { sku: string; label: string; shield: Shield; size: string; model: number | null; current: number | null; current_from: string | null;
  open: { id: string; status: string; price: number; version: number } | null; state: "same" | "diff" | "pending" | "na" }
const IDX: Record<string, number> = { "0.75": 0, "1": 1, "1.5": 2, "2.5": 3 };

export async function syncRows(c: PoolClient, run: RunRow | null, today: string): Promise<SyncRow[]> {
  const scope = await f120Scope(c);
  const open = (await c.query(`select distinct on (sku) id, sku, status, version, (rules->>'price_vnd')::float8 price from kmc.price_policies
                               where kind = 'list_price' and status in ('draft','pending') and coalesce(rules->>'channel','truc_tiep') = $1 order by sku, version desc`, [KAVIX_CHANNEL])).rows;
  const out: SyncRow[] = [];
  for (const s of scope) {
    const i = IDX[String(s.section_mm2)], sh: Shield = s.shielded ? "S" : "U";
    const model = run?.result?.[sh]?.rows?.[i]?.retail?.v ?? null;
    const cur = await kavixPriceAt(c, s.sku, today);
    const o = open.find((x) => x.sku === s.sku);
    const state: SyncRow["state"] = model == null ? "na" : o?.status === "pending" && Number(o.price) === model ? "pending" : cur?.price === model ? "same" : "diff";
    out.push({ sku: s.sku, label: s.label, shield: sh, size: SIZES[i], model, current: cur?.price ?? null, current_from: cur?.effective_from ?? null,
      open: o ? { id: o.id, status: o.status, price: Number(o.price), version: o.version } : null, state });
  }
  return out;
}

/** Trình duyệt: mọi mã có giá bán lẻ theo bảng khác giá đang áp dụng → 1 bản chờ duyệt (bản nháp/chờ duyệt cũ khác giá được rút về nháp). */
export async function submitFromModel(c: PoolClient, v: Viewer, today: string): Promise<number> {
  const run = await latestRun(c);
  if (!run) throw new AppError("NO_RUN", "Chưa có kết quả Bảng so sánh", 409);
  let n = 0;
  for (const r of await syncRows(c, run, today)) {
    if (r.state !== "diff" || r.model == null) continue;
    if (r.open?.status === "pending") await setKavixStatus(c, v, r.open.id, "draft", "");
    const id = await createKavixDraft(c, v, { sku: r.sku, price: r.model, effectiveFrom: today, note: `Theo Bảng so sánh giá (cột KAVIX bán lẻ), lần tính ${run.calc_date}, tham số v${run.version}` });
    await setKavixStatus(c, v, id, "pending", "");
    n++;
  }
  return n;
}

/** Giám đốc duyệt/từ chối các bản chờ duyệt trên Bảng so sánh. Quyền: CEO hoặc ID có quyền BoD (kiểm trong setKavixStatus + trigger DB). */
export async function decideFromModel(c: PoolClient, v: Viewer, ids: string[], to: "approved" | "rejected", note: string): Promise<number> {
  for (const id of ids) await setKavixStatus(c, v, id, to, note);
  return ids.length;
}
