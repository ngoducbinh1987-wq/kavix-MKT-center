/* Bảng giá theo mô hình Excel CEO duyệt — lưu tham số (phiên bản), tính tuần/thủ công, đọc kết quả. RLS: chỉ ID có quyền 'intel'. */
import type { PoolClient } from "pg";
import { AppError } from "@/lib/util";
import { computeModel, MODEL_VERSION, type ModelParams, type Market, type ModelResult } from "./costModel";
import { spotAt, prevMonthAvg, weekStartOf, type Index } from "./f120";
import { scheduleDue } from "./store";

export interface ParamsRow { id: string; version: number; params: ModelParams; note: string; created_by: string; created_at: string }
export interface RunRow { id: string; params_id: string; version: number; week_start: string; calc_date: string; trigger: string; status: string; market: Market & { sources?: Record<string, string> }; result: ModelResult; errors: string[]; started_by: string; created_at: string }

export async function latestParams(c: PoolClient): Promise<ParamsRow | null> {
  return (await c.query(`select id, version, params, note, created_by, created_at from kmc.pricing_model_params order by version desc limit 1`)).rows[0] ?? null;
}

export async function saveParams(c: PoolClient, orgId: string, params: ModelParams, note: string): Promise<ParamsRow> {
  const v = ((await c.query(`select coalesce(max(version),0)::int v from kmc.pricing_model_params`)).rows[0].v as number) + 1;
  return (await c.query(`insert into kmc.pricing_model_params (org_id, version, params, note) values ($1,$2,$3,$4) returning id, version, params, note, created_by, created_at`,
    [orgId, v, JSON.stringify(params), note])).rows[0];
}

/** Thị trường tại ngày tính: LME giao ngay + tỷ giá bán VCB (tự cập nhật), LME bình quân tháng trước cho đồng Kavix; LLDPE/Brent nhập tay trong tham số. */
export async function marketAt(c: PoolClient, p: ModelParams, calcDate: string): Promise<{ m: Market | null; errors: string[] }> {
  const idx = (await c.query(`select id, series, period_kind, to_char(as_of,'YYYY-MM-DD') as_of, value::float8 value, unit, source from kmc.market_indices
                              where status = 'active' and as_of <= $1`, [calcDate])).rows as Index[];
  const errors: string[] = [];
  const lme = spotAt(idx, "copper_lme", calcDate), fx = spotAt(idx, "fx_usd_vnd", calcDate), avg = prevMonthAvg(idx, "copper_lme", calcDate);
  if (!lme) errors.push("Thiếu giá đồng LME giao ngay");
  if (!fx) errors.push("Thiếu tỷ giá bán USD Vietcombank");
  if (!avg) errors.push("Thiếu LME bình quân tháng trước");
  else if (!avg.exact) errors.push(`LME bình quân tháng ${avg.target.slice(0, 7)} chưa có, tạm dùng tháng ${avg.ix.as_of.slice(0, 7)}`);
  if (!lme || !fx) return { m: null, errors };
  return {
    m: { lme: lme.value, lme_date: lme.as_of, fx: fx.value, fx_date: fx.as_of, lldpe: p.current_manual.lldpe, brent: p.current_manual.brent,
         lme_month_avg: avg?.ix.value ?? null, lme_month: avg ? avg.ix.as_of.slice(0, 7) : null },
    errors,
  };
}

export async function runModel(c: PoolClient, orgId: string, trigger: "schedule" | "manual" | "params", calcDate: string): Promise<RunRow> {
  const pr = await latestParams(c);
  if (!pr) throw new AppError("NO_MODEL", "Chưa có tham số mô hình giá", 409);
  const { m, errors } = await marketAt(c, pr.params, calcDate);
  let result: ModelResult | Record<string, never> = {}, status: "ok" | "partial" | "failed" = "failed";
  if (m) {
    const r = computeModel(pr.params, m);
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
