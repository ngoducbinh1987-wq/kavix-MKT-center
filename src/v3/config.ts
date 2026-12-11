/* KMC V3 — công tắc. Thiếu khóa org_settings.v3 (hoặc enabled = false) → hệ thống chạy đúng như V2.3.
   Bật/tắt: npm run v3 -- on|off|status (scripts/v3.ts). Rollback tức thời, không cần deploy lại. */
import type { PoolClient } from "pg";

export interface V3Config {
  enabled: boolean;
  /** Kỹ năng theo bước việc thay cho kiến thức nạp sẵn mọi lần gọi. */
  skills: boolean;
  /** Ai lập lịch + lập kế hoạch: kmc (engine + schedules) hoặc paperclip (nhịp + routine). Thực thi luôn qua hàng đợi KMC có khóa. */
  orchestrator: "kmc" | "paperclip";
  /** Paperclip lỡ hẹn nhịp cố định quá số phút này → KMC tự lập kế hoạch lại (không để phòng marketing đứng im). */
  paperclip_fallback_min: number;
  /** JSON sai định dạng → sửa bằng model rẻ thay vì trả tiền gọi lại từ đầu. */
  json_repair: boolean;
  /** Trần token đầu ra tự học theo lịch sử từng bước việc: lượt từng bị cắt cụt thì lần sau nới trần ngay từ đầu (chỉ trả tiền theo token thật). */
  adaptive_output: boolean;
  /** Nghiên cứu bài viết: model rẻ trước, chỉ lên model mạnh khi không đủ nguồn. */
  research_cheap_first: boolean;
  /** Trần tháng cho việc tự đánh giá (benchmark, đề thi) — không tạo doanh thu nên không được lấn ngân sách kinh doanh. */
  eval_month_cap_vnd: number;
  /** Phần hạn mức AI ngày việc tự đánh giá được dùng (mặc định 0,5 — chừa nửa cho việc kinh doanh). CEO duyệt riêng một đợt thi thì nâng tạm. */
  eval_day_share: number;
  /** Trần tháng theo 7 vị trí (kmc.positions.month_cap_vnd). */
  position_caps: boolean;
  /** KPI thử nghiệm tuần của CEO (20 đại lý, 50 nhà thầu, 10 cơ hội, 5 bài, 1 báo cáo). */
  weekly_targets: Partial<Record<"dealers_sourced" | "contractors_sourced" | "opportunities" | "articles_published" | "market_reports", number>>;
  /** Số lượt tìm doanh nghiệp / quét thị trường tối đa engine được mở thêm mỗi ngày để kịp KPI. */
  max_discover_per_day: number;
  max_scan_per_day: number;
  /** Số lượt xác minh doanh nghiệp (W21, 5 hồ sơ/lượt) engine được mở thêm mỗi ngày khi KPI tuần chậm mà còn hồ sơ chờ. */
  max_verify_per_day: number;
}

export const V3_OFF: V3Config = {
  enabled: false, skills: false, orchestrator: "kmc", paperclip_fallback_min: 90, json_repair: false, adaptive_output: false, research_cheap_first: false,
  eval_month_cap_vnd: Number.POSITIVE_INFINITY, eval_day_share: 1, position_caps: false, weekly_targets: {}, max_discover_per_day: 0, max_scan_per_day: 0, max_verify_per_day: 0,
};
export const V3_ON: V3Config = {
  enabled: true, skills: true, orchestrator: "kmc", paperclip_fallback_min: 90, json_repair: true, adaptive_output: true, research_cheap_first: true,
  eval_month_cap_vnd: 60_000, eval_day_share: 0.5, position_caps: true,
  weekly_targets: { dealers_sourced: 20, contractors_sourced: 50, opportunities: 10, articles_published: 5, market_reports: 1 },
  max_discover_per_day: 3, max_scan_per_day: 2, max_verify_per_day: 4,
};

export async function v3Config(c: PoolClient): Promise<V3Config> {
  const v = (await c.query("select value from kmc.org_settings where key = 'v3'")).rows[0]?.value as Partial<V3Config> | undefined;
  return v?.enabled ? { ...V3_ON, ...v } : V3_OFF;
}
