/* KMC V3 — định nghĩa chỉ số (SQL). Không import gì để engine và màn hình dùng chung mà không vòng lặp module. */
const DEALER = "('npp_tinh','dai_ly_vat_tu_dien','dai_ly_pccc')";
const CONTRACTOR = "('nha_thau_pccc','nha_thau_me','nha_thau_bms','nha_thau_dien','doi_thi_cong')";
export const SOURCED = "co.status not in ('rejected','merged') and exists (select 1 from kmc.company_evidence e where e.company_id = co.id and e.source_url ~ '^https?://')";

/** SQL các chỉ số tuần V3 ($1 = từ, $2 = đến). Dùng chung cho mục tiêu (engine) và báo cáo. */
export const V3_METRIC_SQL = {
  dealers_sourced: `select count(*)::float v from kmc.companies co where co.category in ${DEALER} and co.created_at >= $1 and co.created_at < $2 and ${SOURCED}`,
  contractors_sourced: `select count(*)::float v from kmc.companies co where co.category in ${CONTRACTOR} and co.created_at >= $1 and co.created_at < $2 and ${SOURCED}`,
  // Cơ hội = tín hiệu dự án/gói thầu/nhà thầu/nhà phân phối có nguồn tin cậy ≥ 0,5, không hết hạn ∪ lead thật lên đủ điều kiện.
  opportunities: `select ((select count(*) from kmc.market_signals s where s.kind in ('project','tender','contractor','distributor') and s.confidence >= 0.5 and s.status not in ('expired','dismissed') and s.created_at >= $1 and s.created_at < $2)
                       + (select count(distinct le.lead_id) from kmc.lead_events le join kmc.leads l on l.id = le.lead_id where le.to_stage in ('qualified','rfq') and not l.is_test and le.created_at >= $1 and le.created_at < $2))::float v`,
  market_reports: `select count(*)::float v from kmc.reports where report_type = 'market' and data_as_of >= $1 and data_as_of < $2`,
} as const;
export type V3Metric = keyof typeof V3_METRIC_SQL;

