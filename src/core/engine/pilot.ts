/* KMC V2.1 — Vận hành thử nghiệm 30 ngày: chỉ tiêu mục tiêu (do CEO đặt trong đặc tả V2.1) và kết quả THỰC TẾ đo bằng SQL.
   Không dữ liệu giả: lead thử ("TEST", lý do thua 'thử nghiệm'), benchmark, bài không đăng đều bị loại. Chưa có dữ liệu → null. */
import type { PoolClient } from "pg";

export interface PilotConfig { start: string; days: number; source: string; targets: Record<string, number> }
export const PILOT_DEFAULT: PilotConfig = {
  start: "2026-12-07", days: 30, source: "CEO — đặc tả KMC V2.1 (07/12/2026)",
  targets: { companies_verified: 100, opportunities_to_sales: 20, leads_real: 10, articles_published: 8, campaigns_tracked: 1, tasks_accountable_pct: 100, ai_error_pct: 5, qa_first_pass_pct: 90 },
};
export const PILOT_LABEL: Record<string, { label: string; dir: "min" | "max"; unit?: "pct" }> = {
  companies_verified: { label: "Doanh nghiệp đã xác minh (MST hợp lệ, không cờ, hoặc người xác minh)", dir: "min" },
  profiles_sourced: { label: "Hồ sơ doanh nghiệp có nguồn (chưa chắc đã xác minh) — tham khảo", dir: "min" },
  opportunities_to_sales: { label: "Cơ hội đủ điều kiện đã chuyển Sales", dir: "min" },
  leads_real: { label: "Lead mới có nhu cầu thực tế", dir: "min" },
  articles_published: { label: "Bài SEO chuyên sâu đã đăng", dir: "min" },
  campaigns_tracked: { label: "Chiến dịch thật có theo dõi chuyển đổi", dir: "min" },
  tasks_accountable_pct: { label: "Việc có người chịu trách nhiệm, hạn, tiêu chí", dir: "min", unit: "pct" },
  ai_error_pct: { label: "Tỉ lệ lỗi gọi AI", dir: "max", unit: "pct" },
  qa_first_pass_pct: { label: "Đầu ra đạt kiểm duyệt lần đầu", dir: "min", unit: "pct" },
};

const SQL: Record<string, string> = {
  // V2.2: 3 mức tách bạch. "Hồ sơ có nguồn" ≠ "Doanh nghiệp xác minh" ≠ "Lead có nhu cầu".
  // Xác minh = người đã xác minh (verified_at) HOẶC đủ MST hợp lệ + không cờ kiểm chứng + không cần xác minh. Đếm theo ngày xác minh/tạo trong kỳ.
  companies_verified: `select count(*)::float v from kmc.companies co where co.status not in ('rejected','merged')
                         and coalesce(co.verified_at, co.created_at) >= $1 and coalesce(co.verified_at, co.created_at) < $2
                         and exists (select 1 from kmc.company_evidence e where e.company_id = co.id and e.source_url ~ '^https?://')
                         and (co.verified_at is not null or (co.tax_code ~ '^\\d{10}(-\\d{3})?$' and not co.needs_verification and coalesce(jsonb_array_length(co.score_breakdown->'flags'),0) = 0))`,
  profiles_sourced: `select count(*)::float v from kmc.companies co where co.created_at >= $1 and co.created_at < $2 and co.status not in ('rejected','merged')
                       and exists (select 1 from kmc.company_evidence e where e.company_id = co.id and e.source_url ~ '^https?://')`,
  // Cơ hội đủ điều kiện = doanh nghiệp đã xác minh hạng A/B có Sales phụ trách ∪ lead lên đủ điều kiện; gộp theo doanh nghiệp (không đếm 2 lần).
  opportunities_to_sales: `select count(*)::float v from (
        select co.id::text k from kmc.companies co where co.status not in ('rejected','merged') and co.tier in ('A','B') and co.owner_user_id is not null
           and coalesce(co.verified_at, co.created_at) >= $1 and coalesce(co.verified_at, co.created_at) < $2
           and (co.verified_at is not null or (co.tax_code ~ '^\\d{10}(-\\d{3})?$' and not co.needs_verification and coalesce(jsonb_array_length(co.score_breakdown->'flags'),0) = 0))
        union
        select coalesce(l.company_id::text, 'lead:' || l.id) from kmc.leads l
         where exists (select 1 from kmc.lead_events le where le.lead_id = l.id and le.to_stage in ('qualified','assigned','rfq','quoted') and le.created_at >= $1 and le.created_at < $2)
           and coalesce(l.contact_name,'') !~* '^test|kmc' and coalesce(l.need,'') !~* 'thử kết nối') x`,
  leads_real: `select count(*)::float v from kmc.leads l where l.created_at >= $1 and l.created_at < $2 and l.stage <> 'opted_out'
                 and coalesce(l.lost_reason,'') !~* 'thử|test' and coalesce(l.contact_name,'') !~* '^test|kmc' and coalesce(l.need,'') !~* 'thử kết nối'`,
  articles_published: `select count(distinct content_item_id)::float v from kmc.publications where environment = 'production' and status = 'published' and published_at >= $1 and published_at < $2`,
  campaigns_tracked: `select count(*)::float v from kmc.campaigns c where c.status in ('active','done') and coalesce(c.end_date, current_date) >= ($1::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date
                        and c.created_at < $2 and (c.utm_campaign is not null or exists (select 1 from kmc.metrics_daily m where m.campaign_id = c.id))`,
  tasks_accountable_pct: `select case when count(*) > 0 then 100.0 * count(*) filter (where (agent_id is not null or owner_user_id is not null) and due_at is not null and acceptance_criteria <> '[]'::jsonb) / count(*) end v
                            from kmc.tasks where created_at >= $1 and created_at < $2`,
  ai_error_pct: `select case when count(*) filter (where mode not in ('cache_hit','blocked')) > 0 then 100.0 * count(*) filter (where error_code is not null and mode <> 'blocked')
                         / count(*) filter (where mode not in ('cache_hit','blocked')) end v from kmc.llm_calls where created_at >= $1 and created_at < $2`,
  qa_first_pass_pct: `select case when count(*) > 0 then 100.0 * count(*) filter (where output_json->>'summary' like 'QA PASS%') / count(*) end v
                        from kmc.tasks t where t.step_key = 'qa' and t.qa_rounds = 0 and t.status = 'succeeded' and t.created_at >= $1 and t.created_at < $2
                         and not exists (select 1 from kmc.content_items ci where ci.task_id in (select id from kmc.tasks x where x.root_id = t.root_id) and ci.content_type = 'benchmark')`,
};

export async function pilotConfig(c: PoolClient): Promise<PilotConfig> {
  const v = (await c.query("select value from kmc.org_settings where key = 'pilot_30d'")).rows[0]?.value as PilotConfig | undefined;
  return v ?? PILOT_DEFAULT;
}

export async function pilotStatus(c: PoolClient, now = new Date()) {
  const cfg = await pilotConfig(c);
  const from = new Date(Date.parse(cfg.start + "T00:00:00Z") - 7 * 3600_000);
  const to = new Date(from.getTime() + cfg.days * 86_400_000);
  const until = now < to ? now : to;
  const elapsed = Math.max(0, Math.min(1, (until.getTime() - from.getTime()) / (to.getTime() - from.getTime())));
  const rows = [];
  for (const [k, target] of Object.entries(cfg.targets)) {
    const v = (await c.query(SQL[k], [from, to])).rows[0]?.v;
    const actual = v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10;
    const m = PILOT_LABEL[k];
    const ok = actual === null ? null : m.dir === "max" ? actual <= target : actual >= (m.unit === "pct" ? target : target * elapsed * 0.7);
    rows.push({ key: k, label: m.label, unit: m.unit ?? null, dir: m.dir, target, actual, on_track: ok });
  }
  // Chỉ số tham khảo (không có mục tiêu): hồ sơ có nguồn — để không lẫn với doanh nghiệp đã xác minh.
  const info = (await c.query(SQL.profiles_sourced, [from, to])).rows[0]?.v;
  rows.splice(1, 0, { key: "profiles_sourced", label: PILOT_LABEL.profiles_sourced.label, unit: null, dir: "min" as const, target: null as unknown as number, actual: info == null ? null : Number(info), on_track: null });
  return { start: cfg.start, end: to.toISOString().slice(0, 10), days: cfg.days, elapsed, source: cfg.source, rows };
}
