/* KMC V4 — điều kiện nghiệm thu KIỂM ĐƯỢC BẰNG DỮ LIỆU (tiêu chí 8) và quy trình ROLLBACK/ngoại lệ chi tiết (tiêu chí 9) của 12 SOP.
   Bổ sung sau nhận xét A02 ngày 13/12/2026 (SOP-05 85/100: thiếu kỳ kiểm, truy vấn đối soát, rollback chưa rõ ai/khi nào).
   SQL: chỉ SELECT một dòng, cột gia_tri (số đo) và dat (boolean). Chạy bằng quyền kmc_worker + RLS, như KPI. */

export interface NghiemThu { tieu_chi: string; ky: string; sql: string; dat_khi: string }
export interface Rollback { khi: string; ai: string; han: string; lam: string; bao: string }
export interface ThuLai { loi: string; lan: number; cach_phut: number; bao_khi: string }
export interface SopNghiemThu { nghiem_thu: NghiemThu[]; rollback: Rollback[]; thu_lai: ThuLai[] }

const D7 = "now() - interval '7 days'";
const D30 = "now() - interval '30 days'";
const V4 = "'2026-12-13'::date"; // ngày V4 chạy thật (CEO duyệt production 13/12/2026)
const ICT = "(now() at time zone 'Asia/Ho_Chi_Minh')::date";

/** Số ngày chi vượt trần ngày của một nền tảng, từ ngày V4 chạy thật. */
const overCap = (p: string) => `select count(*) gia_tri, count(*) = 0 dat from (select a.date, sum(a.spend_vnd) chi,
  (select b.limit_amount from kmc.budgets b where b.scope = 'ads:${p}:day' and b.approved_by is not null and b.period_start <= a.date order by b.period_start desc limit 1) tran
  from kmc.ad_daily a where a.platform = '${p}' and a.level = 'campaign' and a.date >= ${V4} and a.date <= ${ICT} group by a.date) x where tran is not null and chi > tran`;

/** Nhiệm vụ COMPLETED của SOP thiếu bằng chứng hoặc chưa đạt nghiệm thu (phải = 0). */
const doneNoEvidence = (sop: string) => `select count(*) filter (where state = 'COMPLETED' and (jsonb_array_length(evidence) = 0 or not coalesce(acceptance_met, false))) gia_tri,
  count(*) filter (where state = 'COMPLETED' and (jsonb_array_length(evidence) = 0 or not coalesce(acceptance_met, false))) = 0 and count(*) filter (where state = 'COMPLETED') > 0 dat
  from kmc.work_items where sop_id = '${sop}' and updated_at > ${D30}`;

const ROLLBACK_WI: Rollback = { khi: "Nhiệm vụ đã COMPLETED nhưng A02 hoặc CEO phát hiện sai", ai: "A01", han: "trong lượt kế tiếp (≤ 24 giờ)",
  lam: "Không sửa lịch sử: tạo nhiệm vụ sửa mới liên kết nhiệm vụ cũ (inputs.sua_cho), làm lại đúng vòng đời; nhật ký cũ giữ nguyên", bao: "CEO nếu có chi tiền hoặc ảnh hưởng khách" };

export const SOP_NGHIEM_THU: Record<string, SopNghiemThu> = {
  "SOP-01": {
    nghiem_thu: [
      { tieu_chi: "Kế hoạch tháng hiện tại có CEO duyệt", ky: "tháng hiện tại", dat_khi: "≥ 1 nhiệm vụ SOP-01 có ceo_approved_by",
        sql: `select count(*) gia_tri, count(*) > 0 dat from kmc.work_items where sop_id = 'SOP-01' and ceo_approved_by is not null and created_at >= date_trunc('month', now())` },
      { tieu_chi: "Mọi nhiệm vụ SOP-01 có tiêu chuẩn nghiệm thu đo được", ky: "30 ngày", dat_khi: "0 nhiệm vụ thiếu acceptance_criteria",
        sql: `select count(*) filter (where jsonb_array_length(acceptance_criteria) = 0) gia_tri, count(*) filter (where jsonb_array_length(acceptance_criteria) = 0) = 0 dat from kmc.work_items where sop_id = 'SOP-01' and created_at > ${D30}` },
    ],
    rollback: [{ khi: "Kế hoạch đã duyệt nhưng số thực tế lệch > 30% sau 2 tuần", ai: "A01 đề xuất, CEO quyết", han: "trong 3 ngày", lam: "Giữ kế hoạch cũ đến khi CEO duyệt bản sửa; bản sửa là nhiệm vụ SOP-01 mới", bao: "CEO" }, ROLLBACK_WI],
    thu_lai: [{ loi: "A12 REVISE", lan: 2, cach_phut: 0, bao_khi: "Vòng 3 → CEO quyết (PENDING_APPROVAL)" }],
  },
  "SOP-02": {
    nghiem_thu: [
      { tieu_chi: "Nhiệm vụ COMPLETED đều có bằng chứng và đạt nghiệm thu", ky: "30 ngày", dat_khi: "0 vi phạm",
        sql: `select count(*) filter (where state = 'COMPLETED' and (jsonb_array_length(evidence) = 0 or not coalesce(acceptance_met, false))) gia_tri, count(*) filter (where state = 'COMPLETED' and (jsonb_array_length(evidence) = 0 or not coalesce(acceptance_met, false))) = 0 dat from kmc.work_items where updated_at > ${D30}` },
      { tieu_chi: "Nhiệm vụ cần CEO đã qua cổng đều có người duyệt", ky: "30 ngày", dat_khi: "0 vi phạm",
        sql: `select count(*) gia_tri, count(*) = 0 dat from kmc.work_items where requires_ceo and state in ('APPROVED','EXECUTING','VERIFYING','COMPLETED') and ceo_approved_by is null and ceo_override_by is null and updated_at > ${D30}` },
      { tieu_chi: "Nhiệm vụ BLOCKED đều có lý do", ky: "hiện tại", dat_khi: "0 vi phạm",
        sql: `select count(*) gia_tri, count(*) = 0 dat from kmc.work_items where state = 'BLOCKED' and coalesce(blocked_reason, '') = ''` },
    ],
    rollback: [ROLLBACK_WI,
      { khi: "Nhiệm vụ FAILED", ai: "A01", han: "trong lượt kế tiếp (≤ 24 giờ)", lam: "Đọc lỗi, chuyển FAILED → READY, làm lại đúng vòng đời; FAILED lần 2 → BLOCKED kèm lý do", bao: "CEO khi FAILED lần 2" },
      { khi: "Paperclip báo trùng khóa khi tạo việc", ai: "A01", han: "trong cùng lượt", lam: "xem_nhiem_vu tra việc theo khóa và dùng lại; không tạo lại; tra không được thì ghi lỗi vào ket_thuc_luot", bao: "không (ghi nhật ký)" }],
    thu_lai: [{ loi: "Chuyển trạng thái bị DB chặn", lan: 0, cach_phut: 0, bao_khi: "Không thử lại cùng bước; đọc lỗi, đi đúng bước" },
      { loi: "Nhiệm vụ FAILED", lan: 1, cach_phut: 1440, bao_khi: "FAILED lần 2 → BLOCKED, báo CEO" }],
  },
  "SOP-03": {
    nghiem_thu: [
      { tieu_chi: "Lệnh quảng cáo Google có lý do", ky: "7 ngày", dat_khi: "0 lệnh thiếu lý do",
        sql: `select count(*) filter (where coalesce(reason, '') = '') gia_tri, count(*) filter (where coalesce(reason, '') = '') = 0 dat from kmc.ad_actions where platform = 'google' and created_at > ${D7}` },
      { tieu_chi: "Không ngày nào chi Google vượt trần ngày CEO duyệt", ky: "từ 13/12/2026 (V4 chạy thật)", dat_khi: "0 ngày", sql: overCap("google") },
      { tieu_chi: "Lượt SOP-03 COMPLETED có bằng chứng", ky: "30 ngày", dat_khi: "≥ 1 lượt, 0 thiếu bằng chứng", sql: doneNoEvidence("SOP-03") },
    ],
    rollback: [
      { khi: "Tạm dừng/phủ định nhầm làm mất chuyển đổi (lead giảm > 50% so với 7 ngày trước)", ai: "A01", han: "trong 24 giờ", lam: "Bật lại/xóa phủ định qua phiếu CEO (bật là việc cần duyệt), ghi ad_actions kèm lý do", bao: "CEO" },
      ROLLBACK_WI,
    ],
    thu_lai: [{ loi: "API Google lỗi", lan: 3, cach_phut: 15, bao_khi: "Lần 3 thất bại → BLOCKED + báo CEO" }],
  },
  "SOP-04": {
    nghiem_thu: [
      { tieu_chi: "Lệnh quảng cáo Facebook có lý do", ky: "7 ngày", dat_khi: "0 lệnh thiếu lý do",
        sql: `select count(*) filter (where coalesce(reason, '') = '') gia_tri, count(*) filter (where coalesce(reason, '') = '') = 0 dat from kmc.ad_actions where platform = 'meta' and created_at > ${D7}` },
      { tieu_chi: "Lead Messenger đều có Sales phụ trách", ky: "7 ngày", dat_khi: "0 lead chưa giao",
        sql: `select count(*) filter (where sales_owner is null) gia_tri, count(*) filter (where sales_owner is null) = 0 dat from kmc.leads where source = 'meta_messenger' and not is_test and created_at > ${D7}` },
      { tieu_chi: "Không ngày nào chi Facebook vượt trần ngày CEO duyệt", ky: "từ 13/12/2026 (V4 chạy thật)", dat_khi: "0 ngày", sql: overCap("meta") },
    ],
    rollback: [
      { khi: "Tạm dừng nhầm nhóm quảng cáo đang ra hội thoại", ai: "A01", han: "trong 24 giờ", lam: "Phiếu CEO bật lại (bật cần duyệt), ghi ad_actions", bao: "CEO" },
      { khi: "Lead Messenger tạo sai (trùng, spam)", ai: "Sales phụ trách", han: "trong 24 giờ", lam: "Đánh dấu lost kèm lost_reason; không xóa", bao: "không" },
    ],
    thu_lai: [{ loi: "API Meta lỗi tạm thời", lan: 3, cach_phut: 15, bao_khi: "Lần 3 thất bại → BLOCKED + báo CEO" }],
  },
  "SOP-05": {
    nghiem_thu: [
      { tieu_chi: "Không tín hiệu mới nào quá 48 giờ chưa kết luận", ky: "tại thời điểm kiểm", dat_khi: "0",
        sql: `select count(*) gia_tri, count(*) = 0 dat from kmc.market_signals where status = 'new' and observed_at < now() - interval '48 hours' and (due_at is null or due_at > ${D30})` },
      { tieu_chi: "Cơ hội từ tín hiệu đều có nguồn, Sales phụ trách và bước tiếp theo", ky: "7 ngày", dat_khi: "0 thiếu, ≥ 1 cơ hội",
        sql: `select count(*) filter (where s.source_url is null or l.sales_owner is null or coalesce(l.next_action, '') = '') gia_tri, count(*) > 0 and count(*) filter (where s.source_url is null or l.sales_owner is null or coalesce(l.next_action, '') = '') = 0 dat from kmc.market_signals s join kmc.leads l on l.id = s.linked_id where s.linked_type = 'lead' and s.updated_at > ${D7}` },
      // Tin Sales trả lời khách qua Messenger có phiếu duyệt (approval_id) là người gửi, không phải tự gửi (14/12: 3 lệnh send_sales_message đều có duyệt).
      { tieu_chi: "Không có tin nhắn/email TỰ GỬI cho khách (không phiếu duyệt)", ky: "7 ngày", dat_khi: "0 lệnh gửi khách không có approval_id",
        sql: `select count(*) gia_tri, count(*) = 0 dat from kmc.outbox where created_at > ${D7} and action_type not in ('publish_website', 'publish_social') and approval_id is null` },
    ],
    rollback: [
      { khi: "Cơ hội tạo sai (nguồn không đúng, trùng khách, khách Heizka)", ai: "A01 phát hiện hoặc Sales báo", han: "trong 24 giờ", lam: "Lead → lost kèm lost_reason; tín hiệu → dismissed, outcome ghi lý do; không xóa", bao: "Sales phụ trách" },
      { khi: "Đã giao Sales nhưng sai người/tỉnh", ai: "A01", han: "trong 4 giờ", lam: "cap_nhat_lead đổi Sales đang hoạt động, ghi lead_events", bao: "Sales cũ và mới" },
    ],
    thu_lai: [{ loi: "n8n lỗi thu thập", lan: 2, cach_phut: 30, bao_khi: "Lần 2 thất bại → E-LOI-WORKFLOW, báo CEO" }],
  },
  "SOP-06": {
    nghiem_thu: [
      { tieu_chi: "Lead đang mở đều có Sales, bước tiếp theo và hạn", ky: "lead tạo trong 30 ngày", dat_khi: "0 thiếu",
        sql: `select count(*) filter (where sales_owner is null or coalesce(next_action, '') = '' or next_action_at is null) gia_tri, count(*) filter (where sales_owner is null or coalesce(next_action, '') = '' or next_action_at is null) = 0 dat from kmc.leads where not is_test and stage not in ('won', 'lost') and created_at > ${D30}` },
      // Đo bằng first_contact_at (Sales liên hệ thật), không bằng last_activity_at: A01 ghi bước tiếp cũng cập nhật hoạt động (13/12: 6 lead quá SLA, 0 lead Sales đã liên hệ).
      { tieu_chi: "Lead quá hạn SLA mà Sales chưa liên hệ", ky: "tại thời điểm kiểm", dat_khi: "0",
        sql: `select count(*) gia_tri, count(*) = 0 dat from kmc.leads where not is_test and stage not in ('won', 'lost') and sla_due_at < now() and first_contact_at is null` },
    ],
    rollback: [{ khi: "Giao nhầm Sales hoặc ghi sai bước tiếp theo", ai: "A01", han: "trong 4 giờ", lam: "cap_nhat_lead sửa, ghi lead_events; không đổi giai đoạn thay Sales", bao: "Sales liên quan" }],
    thu_lai: [{ loi: "Webhook lead lỗi dữ liệu", lan: 0, cach_phut: 0, bao_khi: "Ghi dead_letters ngay, báo CEO trong ngày" }],
  },
  "SOP-07": {
    nghiem_thu: [
      { tieu_chi: "Chi AI tháng không vượt trần tháng", ky: "tháng hiện tại", dat_khi: "chi ≤ trần",
        sql: `select round(sum(c.cost_vnd)) gia_tri, coalesce(sum(c.cost_vnd), 0) <= coalesce((select b.limit_amount from kmc.budgets b where b.scope = 'ai:month' and b.approved_by is not null order by b.period_start desc limit 1), 450000) dat from kmc.llm_calls c where c.created_at >= date_trunc('month', now())` },
      { tieu_chi: "Có báo cáo ngân sách tuần (nhiệm vụ SOP-07 COMPLETED có bằng chứng)", ky: "30 ngày", dat_khi: "≥ 1, 0 thiếu bằng chứng", sql: doneNoEvidence("SOP-07") },
    ],
    rollback: [
      { khi: "Báo cáo chi sai số", ai: "A01", han: "trong 24 giờ", lam: "Nhiệm vụ SOP-07 sửa, ghi cả số cũ và số đúng kèm nguồn, mốc synced_at", bao: "CEO" },
      { khi: "Lượt gọi AI bị nhà cung cấp từ chối sau khi đã đặt chỗ ngân sách", ai: "Hệ thống (gateway gọi kmc.release_budget)", han: "ngay khi lượt gọi kết thúc",
        lam: "Trả khoản đặt chỗ: budgets.reserved giảm, cost_reservations.status = 'released' + settled_at (bản ghi xác nhận đã hoàn trả)", bao: "không" },
      { khi: "Lượt gọi AI lỗi giữa chừng, không rõ đã tính tiền chưa", ai: "Hệ thống đánh dấu; Admin đối soát", han: "Admin đối soát trong ngày làm việc",
        lam: "cost_reservations.status = 'unknown' (settle_budget null) → chặn chi tiếp trên trần đó (BUDGET_COST_UNKNOWN) tới khi đối soát xong", bao: "CEO/Admin (thông báo 'AI tạm dừng: cần xác nhận chi phí')" },
    ],
    thu_lai: [{ loi: "Số chi nền tảng chưa đồng bộ", lan: 0, cach_phut: 0, bao_khi: "Ghi 'chưa xác định' + synced_at, không báo riêng" }],
  },
  "SOP-08": {
    nghiem_thu: [
      { tieu_chi: "Phát hiện BLOCK/REVISE có nhiệm vụ đã xử lý tiếp (không bỏ treo)", ky: "hiện tại, rà mỗi tuần (R-SOP08-TUAN)", dat_khi: "0 nhiệm vụ REVISE/BLOCK còn PLANNING quá 48 giờ",
        sql: `select count(*) gia_tri, count(*) = 0 dat from kmc.work_items where a02_verdict in ('REVISE', 'BLOCK') and state = 'PLANNING' and updated_at < now() - interval '48 hours'` },
      // Trần đang hiệu lực hôm nay (CEO có thể đổi theo ngày, vd 14/12 = 10.000 đ), không viết cứng 2.500 đ.
      { tieu_chi: "Chi A12 trong trần ngày đang hiệu lực", ky: "hôm nay", dat_khi: "chi ≤ trần ngày ai:agent:A12:day CEO duyệt",
        // Cùng nguồn với KPI (sổ chi AI llm_calls) và cùng trần đang hiệu lực (A02 14/12: hai phép đo lệch nguồn).
        sql: `select round(coalesce(sum(cost_vnd), 0)) gia_tri, coalesce(sum(cost_vnd), 0) <= coalesce((select b.limit_amount from kmc.budgets b where b.scope = 'ai:agent:A12:day' and b.approved_by is not null and b.period_start <= ${ICT} order by b.period_start desc limit 1), 0) dat from kmc.llm_calls where agent_id = 'A12' and created_at >= (${ICT})::timestamp at time zone 'Asia/Ho_Chi_Minh'` },
    ],
    rollback: [{ khi: "A12 kết luận sai (CEO bác)", ai: "CEO quyết, A01 làm tiếp", han: "CEO trong 24 giờ từ lúc nhận cảnh báo; A01 làm tiếp trong lượt kế tiếp (≤ 24 giờ) sau quyết định", lam: "Không sửa phát hiện; CEO ghi quyết định đè (ceo_override_by), A01 làm tiếp", bao: "A01" }],
    thu_lai: [{ loi: "A12 không khả dụng (thiếu key, lỗi API)", lan: 0, cach_phut: 0, bao_khi: "UNAVAILABLE → PENDING_APPROVAL, CEO quyết trong 24 giờ" },
      { loi: "Hết trần A12, việc rủi ro cao hoặc có chi tiền đang chờ kiểm", lan: 0, cach_phut: 0, bao_khi: "PENDING_APPROVAL, CEO quyết trong 24 giờ" },
      { loi: "Hết trần A12, chỉ nghiệm thu SOP định kỳ", lan: 1, cach_phut: 1440, bao_khi: "Không báo CEO; dời sang ngày sau, lần 2 vẫn hết trần → báo CEO" },
      { loi: "Chỉ thiếu dữ liệu", lan: 0, cach_phut: 0, bao_khi: "A01 giao người có dữ liệu, hạn 48 giờ; quá hạn → báo CEO" }],
  },
  "SOP-09": {
    nghiem_thu: [
      { tieu_chi: "Bài đã đăng đều có phiếu duyệt", ky: "30 ngày", dat_khi: "0 bài đăng thiếu approval_id",
        sql: `select count(*) filter (where approval_id is null) gia_tri, count(*) filter (where approval_id is null) = 0 dat from kmc.publications where status = 'published' and created_at > ${D30}` },
      // Chỉ đếm việc SOP-09 đã chọn nội dung ưu tiên và đóng có bằng chứng (A02 14/12: không đếm mọi nội dung mới).
      { tieu_chi: "Có ít nhất 1 nhiệm vụ chọn nội dung ưu tiên trong tuần, đã COMPLETED có bằng chứng", ky: "7 ngày", dat_khi: "≥ 1",
        sql: `select count(*) gia_tri, count(*) > 0 dat from kmc.work_items where sop_id = 'SOP-09' and state = 'COMPLETED' and jsonb_array_length(evidence) > 0 and coalesce(acceptance_met, false) and updated_at > ${D7}` },
    ],
    rollback: [{ khi: "Bài đã đăng sai thông số", ai: "Quản trị web theo yêu cầu A01", han: "trong 4 giờ", lam: "Gỡ về nháp (không xóa phiên bản), sửa qua QA, đăng lại có duyệt", bao: "CEO và Kỹ thuật BMT" }],
    thu_lai: [{ loi: "WordPress lỗi", lan: 3, cach_phut: 30, bao_khi: "Lần 3 → giao Quản trị web, báo CEO" },
      { loi: "QA trượt", lan: 2, cach_phut: 60, bao_khi: "Lần 2 vẫn trượt → giao Marketing, hạn 24 giờ" }],
  },
  "SOP-10": {
    nghiem_thu: [
      { tieu_chi: "Tín hiệu thị trường trong tuần đều có nguồn", ky: "7 ngày", dat_khi: "0 thiếu nguồn, ≥ 1 tín hiệu",
        sql: `select count(*) filter (where source_url is null) gia_tri, count(*) > 0 and count(*) filter (where source_url is null) = 0 dat from kmc.market_signals where created_at > ${D7}` },
      { tieu_chi: "Có báo cáo thị trường", ky: "30 ngày", dat_khi: "≥ 1",
        sql: `select count(*) gia_tri, count(*) > 0 dat from kmc.reports where report_type = 'market' and created_at > ${D30}` },
    ],
    rollback: [{ khi: "Báo cáo dùng nguồn sai", ai: "A01", han: "trong 24 giờ", lam: "Báo cáo đính chính mới, ghi nguồn đúng; không xóa bản cũ", bao: "CEO" },
      { khi: "Tín hiệu đánh giá sai (cơ hội thật bị bỏ qua hoặc ngược lại)", ai: "A01", han: "trong 24 giờ từ lúc phát hiện", lam: "xu_ly_tin_hieu đánh giá lại, ghi lý do; không xóa tín hiệu", bao: "Sales nếu tín hiệu đã giao" }],
    thu_lai: [{ loi: "Nguồn lỗi/chặn", lan: 3, cach_phut: 1440, bao_khi: "≥ 10 lần lỗi → tắt nguồn, báo A01" },
      { loi: "n8n lỗi", lan: 3, cach_phut: 30, bao_khi: "Lần 3 → E-LOI-WORKFLOW, báo CEO" }],
  },
  "SOP-11": {
    nghiem_thu: [
      { tieu_chi: "Đại lý đã xác minh đều có Sales phụ trách", ky: "hiện tại", dat_khi: "0 thiếu",
        sql: `select count(*) filter (where owner_user_id is null) gia_tri, count(*) > 0 and count(*) filter (where owner_user_id is null) = 0 dat from kmc.companies where verified_at is not null and status <> 'merged'` },
      { tieu_chi: "Đại lý xác minh có MST", ky: "hiện tại", dat_khi: "0 thiếu MST",
        sql: `select count(*) filter (where coalesce(tax_code, '') = '') gia_tri, count(*) filter (where coalesce(tax_code, '') = '') = 0 dat from kmc.companies where verified_at is not null and status <> 'merged'` },
    ],
    rollback: [{ khi: "Đánh dấu xác minh sai", ai: "Sales hoặc A01", han: "trong 24 giờ", lam: "Bỏ verified_at, ghi lý do vào description, giữ hồ sơ", bao: "Sales phụ trách" }],
    thu_lai: [{ loi: "Tra MST không khớp", lan: 3, cach_phut: 1440, bao_khi: "Lần 3 → giữ Prospect, báo Sales" }],
  },
  "SOP-12": {
    nghiem_thu: [
      { tieu_chi: "Báo cáo ngày đều đặn", ky: "7 ngày", dat_khi: "≥ 3 báo cáo ngày làm việc",
        sql: `select count(*) gia_tri, count(*) >= 3 dat from kmc.reports where report_type = 'ceo_daily' and created_at > ${D7}` },
      { tieu_chi: "Báo cáo có mốc dữ liệu", ky: "7 ngày", dat_khi: "0 báo cáo thiếu data_as_of",
        sql: `select count(*) filter (where data_as_of is null) gia_tri, count(*) filter (where data_as_of is null) = 0 dat from kmc.reports where created_at > ${D7}` },
    ],
    rollback: [{ khi: "Báo cáo sai số", ai: "A01", han: "trong 24 giờ từ lúc phát hiện sai số", lam: "Báo cáo đính chính, ghi nguồn và mốc giờ; không sửa báo cáo cũ", bao: "CEO" }],
    // Không thử lại: khoảng cách không áp dụng (0). Thiếu số báo CEO ngay trong báo cáo, không gửi cảnh báo riêng (A02 16/12: hai hướng báo trái nhau).
    thu_lai: [{ loi: "Thiếu số", lan: 0, cach_phut: 0, bao_khi: "Ghi N/A trong báo cáo, mục \"Thiếu số\" cho CEO; không gửi cảnh báo riêng" },
      { loi: "Không có gì mới", lan: 0, cach_phut: 0, bao_khi: "Bỏ qua báo cáo ngày, ghi lý do vào nhiệm vụ; không báo" },
      { loi: "Số lệch nguồn", lan: 0, cach_phut: 0, bao_khi: "Ghi cả hai nguồn và mốc giờ trong báo cáo cho CEO" }],
  },
};
