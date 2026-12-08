/* KMC V3 — định nghĩa chỉ số (SQL). Không import gì để engine và màn hình dùng chung mà không vòng lặp module. */
const DEALER = "('npp_tinh','dai_ly_vat_tu_dien','dai_ly_pccc')";
const CONTRACTOR = "('nha_thau_pccc','nha_thau_me','nha_thau_bms','nha_thau_dien','doi_thi_cong')";
export const SOURCED = "co.status not in ('rejected','merged') and exists (select 1 from kmc.company_evidence e where e.company_id = co.id and e.source_url ~ '^https?://')";

/** SQL các chỉ số tuần V3 ($1 = từ, $2 = đến). Dùng chung cho mục tiêu (engine) và báo cáo. */
export const V3_METRIC_SQL = {
  // Chỉ đếm doanh nghiệp ĐÃ XÁC MINH trong tuần (khớp đăng ký hoặc người xác minh). Hồ sơ mới chỉ có link nguồn không tính là đạt:
  // 08/12/2026 cách đếm cũ báo 41/20 đại lý trong khi cả hệ thống mới xác minh 6 doanh nghiệp.
  dealers_sourced: `select count(*)::float v from kmc.companies co where co.category in ${DEALER} and co.verified_at >= $1 and co.verified_at < $2 and ${SOURCED}`,
  contractors_sourced: `select count(*)::float v from kmc.companies co where co.category in ${CONTRACTOR} and co.verified_at >= $1 and co.verified_at < $2 and ${SOURCED}`,
  // Cơ hội = dự án/gói thầu rõ tỉnh, rõ ngày (≤ 90 ngày), nguồn tin cậy ≥ 0,5, chưa hết hạn ∪ lead thật lên đủ điều kiện.
  // Nhà thầu, nhà phân phối không đếm ở đây vì đã có KPI riêng.
  opportunities: `select ((select count(*) from kmc.market_signals s where s.kind in ('project','tender') and s.province is not null and s.published_on >= (s.created_at - interval '90 days')::date and s.confidence >= 0.5 and s.status not in ('expired','dismissed') and s.created_at >= $1 and s.created_at < $2)
                       + (select count(distinct le.lead_id) from kmc.lead_events le join kmc.leads l on l.id = le.lead_id where le.to_stage in ('qualified','rfq') and not l.is_test and le.created_at >= $1 and le.created_at < $2))::float v`,
  market_reports: `select count(*)::float v from kmc.reports where report_type = 'market' and data_as_of >= $1 and data_as_of < $2`,
} as const;
/** Hồ sơ mới có nguồn trong kỳ (đã xác minh hay chưa) — chỉ để hiển thị bên cạnh KPI, không tính là đạt. */
export const V3_SOURCED_SQL: Partial<Record<keyof typeof V3_METRIC_SQL, string>> = {
  dealers_sourced: `select count(*)::float v from kmc.companies co where co.category in ${DEALER} and co.created_at >= $1 and co.created_at < $2 and ${SOURCED}`,
  contractors_sourced: `select count(*)::float v from kmc.companies co where co.category in ${CONTRACTOR} and co.created_at >= $1 and co.created_at < $2 and ${SOURCED}`,
};
/** Hồ sơ của nhóm đang chờ xác minh và được phép thử ngay (cùng điều kiện với W21). */
export const V3_VERIFY_BACKLOG_SQL: Partial<Record<keyof typeof V3_METRIC_SQL, string>> = Object.fromEntries(([["dealers_sourced", DEALER], ["contractors_sourced", CONTRACTOR]] as const).map(([k, g]) => [k,
  `select count(*)::int n from kmc.companies where category in ${g} and verified_at is null and status not in ('rejected','merged') and verify_attempts < 3 and (verify_last_at is null or verify_last_at < now() - interval '3 days')`]));
export type V3Metric = keyof typeof V3_METRIC_SQL;

