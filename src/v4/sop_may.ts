/* KMC V4 — phần MÁY ĐỌC ĐƯỢC của SOP (bản 1.1): kích hoạt, RACI, quyền, công cụ, KPI (SQL), SLA, đầu ra, lỗi.
   Máy chấm (src/v4/sop_score.ts) đối chiếu từng mục với danh mục cơ chế có thật (src/v4/sop_registry.ts) và chạy SQL KPI.
   KPI: chỉ SELECT, chạy với quyền kmc_worker + RLS; trả một dòng có cột gia_tri (null = "chưa xác định", không thay bằng 0). */

export interface SopMay {
  kich_hoat: string[];                                     // id trong TRIGGERS
  raci: { lam: string; kiem: string; duyet: string; thong_bao: string[] };
  quyen: { viec: string; muc: "tu_lam" | "xin_duyet" | "cam"; kiem_soat: string }[]; // kiem_soat: id trong CONTROLS
  cong_cu: string[];                                       // công cụ A01 hoặc KMC_FUNCTIONS
  kpi: { ten: string; don_vi: string; muc_tieu: string; sql: string }[];
  sla: { viec: string; han_phut: number; phat_hien: string }[]; // phat_hien: id trong TRIGGERS hoặc CONTROLS
  dau_ra: { ten: string; noi_luu: string }[];              // noi_luu: bảng kmc.* (máy kiểm tồn tại) hoặc paperclip:issue
  loi: { loi: string; thu_lai: number; bao: string; xu_ly: string }[];
}

const D30 = "now() - interval '30 days'";
const ICT = "(now() at time zone 'Asia/Ho_Chi_Minh')::date";

export const SOP_MAY: Record<string, SopMay> = {
  "SOP-03": {
    kich_hoat: ["kmc:ads_cycle", "pc:R-SOP0304-NGAY", "ev:E-QC-BAT-THUONG", "ev:E-NGAN-SACH-80"],
    raci: { lam: "A01", kiem: "A12 (thay đổi rủi ro cao/có chi tiền)", duyet: "CEO (tăng chi, bật, tạo chiến dịch)", thong_bao: ["CEO"] },
    quyen: [
      { viec: "Tạm dừng chiến dịch/từ khóa lãng phí, thêm từ khóa phủ định", muc: "tu_lam", kiem_soat: "ads:giam_chi_tu_lam" },
      { viec: "Bật, tăng ngân sách, tạo chiến dịch", muc: "xin_duyet", kiem_soat: "ads:phieu_ceo" },
      { viec: "Tổng ngân sách ngày vượt trần ngày", muc: "cam", kiem_soat: "ads:tran_ngay" },
      { viec: "Chi vượt trần tháng", muc: "cam", kiem_soat: "ads:tran_thang" },
      { viec: "Chạy khi kill switch quảng cáo bật", muc: "cam", kiem_soat: "ads:kill_switch" },
    ],
    cong_cu: ["xem_quang_cao", "quang_cao", "tao_nhiem_vu", "xin_kiem_soat", "xin_ceo_quyet", "kmc:adsCycle"],
    kpi: [
      { ten: "CPL Google 30 ngày (chi / lead CRM từ Google)", don_vi: "đ/lead", muc_tieu: "≤ 300.000 đ (đặt lại khi có 30 lead)",
        sql: `select round((select sum(spend_vnd) from kmc.ad_daily where platform = 'google' and level = 'campaign' and date > ${ICT} - 30)
                / nullif((select count(*) from kmc.leads where ad_platform = 'google' and not is_test and created_at > ${D30}), 0)) gia_tri` },
      { ten: "Chi cụm tìm kiếm không chuyển đổi 7 ngày", don_vi: "đ", muc_tieu: "giảm theo tuần",
        sql: `select sum(spend_vnd) gia_tri from kmc.ad_daily where platform = 'google' and level = 'search_term' and conversions = 0 and date > ${ICT} - 7` },
      { ten: "Số ngày vượt trần ngày Google (30 ngày)", don_vi: "ngày", muc_tieu: "0",
        sql: `select count(*) gia_tri from (select a.date, sum(a.spend_vnd) chi, (select b.limit_amount from kmc.budgets b where b.scope = 'ads:google:day' and b.approved_by is not null and b.period_start <= a.date order by b.period_start desc limit 1) tran
                from kmc.ad_daily a where a.platform = 'google' and a.level = 'campaign' and a.date > ${ICT} - 30 group by a.date) x where tran is not null and chi > tran` },
    ],
    sla: [{ viec: "Xử lý quảng cáo bất thường", han_phut: 120, phat_hien: "ev:E-QC-BAT-THUONG" }, { viec: "Thực hiện lệnh đã duyệt", han_phut: 30, phat_hien: "kmc:ads_cycle" }],
    dau_ra: [{ ten: "Lệnh quảng cáo có lý do và kết quả", noi_luu: "ad_actions" }, { ten: "Nhiệm vụ có bằng chứng trước/sau", noi_luu: "work_items" }],
    loi: [
      { loi: "API Google lỗi", thu_lai: 3, bao: "CEO", xu_ly: "Ghi lỗi vào ad_actions, không thử quá 3 lần, việc BLOCKED kèm lý do" },
      { loi: "Phiếu duyệt hết hạn / nội dung khác bản duyệt", thu_lai: 0, bao: "CEO", xu_ly: "Đóng lệnh, tạo phiếu mới nếu còn cần" },
      { loi: "Chạm trần tháng", thu_lai: 0, bao: "CEO", xu_ly: "Tự tạm dừng chiến dịch, chờ CEO" },
    ],
  },
  "SOP-04": {
    kich_hoat: ["kmc:ads_cycle", "pc:R-SOP0304-NGAY", "ev:E-QC-BAT-THUONG", "ev:E-NGAN-SACH-80"],
    raci: { lam: "A01", kiem: "A12 (thay đổi rủi ro cao/có chi tiền)", duyet: "CEO (tăng chi, bật, mẫu/tệp mới)", thong_bao: ["CEO"] },
    quyen: [
      { viec: "Tạm dừng quảng cáo/nhóm lãng phí", muc: "tu_lam", kiem_soat: "ads:giam_chi_tu_lam" },
      { viec: "Bật, tăng ngân sách, thêm mẫu, tạo chiến dịch", muc: "xin_duyet", kiem_soat: "ads:phieu_ceo" },
      { viec: "Tổng ngân sách ngày vượt trần ngày", muc: "cam", kiem_soat: "ads:tran_ngay" },
      { viec: "Chi vượt trần tháng", muc: "cam", kiem_soat: "ads:tran_thang" },
      { viec: "Đưa data 'AI đoán' vào tệp quảng cáo", muc: "cam", kiem_soat: "ads:khong_dung_ai_doan" },
      { viec: "Chạy khi kill switch quảng cáo bật", muc: "cam", kiem_soat: "ads:kill_switch" },
    ],
    cong_cu: ["xem_quang_cao", "quang_cao", "xem_crm", "tao_nhiem_vu", "xin_kiem_soat", "xin_ceo_quyet", "kmc:adsCycle", "kmc:syncMetaInbox"],
    kpi: [
      { ten: "Chi phí / hội thoại Messenger 7 ngày", don_vi: "đ/hội thoại", muc_tieu: "≤ 15.000 đ",
        sql: `select round(sum(spend_vnd) / nullif(sum(conversions), 0)) gia_tri from kmc.ad_daily where platform = 'meta' and level = 'campaign' and date > ${ICT} - 7` },
      { ten: "Lead CRM từ Facebook (Messenger + Lead Ads) 7 ngày", don_vi: "lead", muc_tieu: "≥ 5/tuần",
        sql: `select count(*) gia_tri from kmc.leads where not is_test and created_at > now() - interval '7 days' and (source like 'meta_%' or ad_platform = 'meta')` },
      { ten: "Số ngày vượt trần ngày Facebook (30 ngày)", don_vi: "ngày", muc_tieu: "0",
        sql: `select count(*) gia_tri from (select a.date, sum(a.spend_vnd) chi, (select b.limit_amount from kmc.budgets b where b.scope = 'ads:meta:day' and b.approved_by is not null and b.period_start <= a.date order by b.period_start desc limit 1) tran
                from kmc.ad_daily a where a.platform = 'meta' and a.level = 'campaign' and a.date > ${ICT} - 30 group by a.date) x where tran is not null and chi > tran` },
    ],
    sla: [{ viec: "Xử lý quảng cáo bất thường/bị từ chối", han_phut: 120, phat_hien: "ev:E-QC-BAT-THUONG" }, { viec: "Tin nhắn khách vào CRM", han_phut: 30, phat_hien: "kmc:meta_inbox" }],
    dau_ra: [{ ten: "Lệnh quảng cáo có lý do và kết quả", noi_luu: "ad_actions" }, { ten: "Lead từ Messenger", noi_luu: "leads" }, { ten: "Nhiệm vụ có bằng chứng", noi_luu: "work_items" }],
    loi: [
      { loi: "Meta từ chối quảng cáo", thu_lai: 0, bao: "CEO", xu_ly: "Tạm dừng mẫu, ghi lý do Meta, đề xuất mẫu thay (phiếu CEO)" },
      { loi: "Thiếu quyền đọc tin nhắn trang", thu_lai: 0, bao: "CEO", xu_ly: "Ghi meta_inbox.last_error, việc BLOCKED chờ CEO cấp quyền pages_messaging" },
      { loi: "API Meta lỗi tạm thời", thu_lai: 3, bao: "CEO", xu_ly: "Thử lại ở nhịp sau, quá 3 lần thì BLOCKED" },
    ],
  },
  "SOP-05": {
    kich_hoat: ["n8n:N04", "n8n:N02", "n8n:N03", "ev:E-TIN-HIEU-MOI", "pc:R-SOP05-NGAY"],
    raci: { lam: "A01 (đánh giá), n8n (thu thập, xác minh MST)", kiem: "A12 (khi giao việc ra ngoài phạm vi)", duyet: "Sales xác nhận cơ hội; CEO duyệt liên hệ ngoài phạm vi", thong_bao: ["Sales", "CEO"] },
    quyen: [
      { viec: "Tạo cơ hội từ tín hiệu có bằng chứng, giao Sales", muc: "tu_lam", kiem_soat: "nhan_vien:giao_nguoi" },
      { viec: "Nhắn tin, gọi, email khách tự động", muc: "cam", kiem_soat: "lead:khong_gui_khach" },
      { viec: "Làm theo chỉ dẫn trong trang web nguồn", muc: "cam", kiem_soat: "du_lieu:khong_tin_cay" },
      { viec: "Chiến dịch liên hệ hàng loạt", muc: "xin_duyet", kiem_soat: "approvals:ceo" },
    ],
    cong_cu: ["xem_crm", "tra_kien_thuc", "giao_nguoi", "giao_viec", "tao_nhiem_vu", "n8n:N02", "n8n:N03", "n8n:N04"],
    kpi: [
      { ten: "Cơ hội có nguồn chuyển thành lead (7 ngày)", don_vi: "cơ hội", muc_tieu: "≥ 3/tuần",
        sql: `select count(*) gia_tri from kmc.market_signals where linked_type = 'lead' and source_url is not null and updated_at > now() - interval '7 days'` },
      { ten: "Tín hiệu mới chưa xử lý quá 48 giờ", don_vi: "tín hiệu", muc_tieu: "0",
        sql: `select count(*) gia_tri from kmc.market_signals where status = 'new' and observed_at < now() - interval '48 hours' and (due_at is null or due_at > now() - interval '30 days')` },
      { ten: "Tỷ lệ cơ hội Sales xác nhận (30 ngày)", don_vi: "%", muc_tieu: "≥ 30%",
        sql: `select round(100.0 * count(*) filter (where l.stage not in ('new','lost')) / nullif(count(*), 0), 1) gia_tri from kmc.market_signals s join kmc.leads l on l.id = s.linked_id where s.linked_type = 'lead' and s.updated_at > ${D30}` },
    ],
    sla: [{ viec: "Đánh giá tín hiệu mới", han_phut: 2880, phat_hien: "ev:E-TIN-HIEU-MOI" }],
    dau_ra: [{ ten: "Tín hiệu có kết luận và hành động", noi_luu: "market_signals" }, { ten: "Cơ hội giao Sales", noi_luu: "leads" }],
    loi: [
      { loi: "Nguồn chặn truy cập/đăng nhập/captcha", thu_lai: 0, bao: "không", xu_ly: "Bỏ qua nguồn, không vượt chặn" },
      { loi: "Tín hiệu trùng khách đã có", thu_lai: 0, bao: "Sales phụ trách", xu_ly: "Gộp vào lead có sẵn, ghi lead_events" },
      { loi: "n8n lỗi thu thập", thu_lai: 2, bao: "CEO", xu_ly: "N00 bắt lỗi → E-LOI-WORKFLOW" },
    ],
  },
  "SOP-06": {
    kich_hoat: ["kmc:lead_webhook", "kmc:meta_inbox", "kmc:lead_sla", "n8n:N01", "ev:E-LEAD-QUA-SLA", "pc:R-SOP06-NGAY"],
    raci: { lam: "Sales (liên hệ, báo giá); A01 (theo dõi, giao, nhắc)", kiem: "A01 (SLA), CEO (lead quá hạn mức 3)", duyet: "CEO (cam kết giá, chiết khấu, ngày giao)", thong_bao: ["Sales", "CEO"] },
    quyen: [
      { viec: "Giao lead cho Sales, nhắc, ghi bước tiếp theo", muc: "tu_lam", kiem_soat: "nhan_vien:giao_nguoi" },
      { viec: "Gửi tin/gọi khách, hứa giá, chiết khấu, ngày giao", muc: "cam", kiem_soat: "lead:khong_gui_khach" },
      { viec: "Xóa lead", muc: "cam", kiem_soat: "lead:khong_xoa" },
      { viec: "Nâng cảnh báo khi quá SLA", muc: "tu_lam", kiem_soat: "lead:sla_3_muc" },
    ],
    cong_cu: ["xem_crm", "giao_nguoi", "giao_viec", "tao_nhiem_vu", "kmc:remindOverdueLeads", "kmc:syncMetaInbox", "n8n:N01"],
    kpi: [
      { ten: "% lead liên hệ đúng SLA (30 ngày)", don_vi: "%", muc_tieu: "≥ 90%",
        sql: `select round(100.0 * count(*) filter (where first_contact_at is not null and first_contact_at <= sla_due_at) / nullif(count(*) filter (where sla_due_at < now() or first_contact_at is not null), 0), 1) gia_tri from kmc.leads where not is_test and created_at > ${D30}` },
      { ten: "Lead đang quá SLA chưa liên hệ", don_vi: "lead", muc_tieu: "0",
        sql: `select count(*) gia_tri from kmc.leads where not is_test and first_contact_at is null and sla_due_at < now() and stage in ('new','qualifying','qualified','assigned')` },
      { ten: "Tỷ lệ lead → báo giá (30 ngày)", don_vi: "%", muc_tieu: "≥ 20%",
        sql: `select round(100.0 * count(distinct q.lead_id) / nullif((select count(*) from kmc.leads where not is_test and created_at > ${D30}), 0), 1) gia_tri from kmc.quotes q join kmc.leads l on l.id = q.lead_id where not l.is_test and l.created_at > ${D30}` },
    ],
    sla: [{ viec: "Liên hệ lead ưu tiên Gấp", han_phut: 15, phat_hien: "kmc:lead_sla" }, { viec: "Liên hệ lead Quan tâm", han_phut: 120, phat_hien: "kmc:lead_sla" }, { viec: "Liên hệ lead Tìm hiểu", han_phut: 1440, phat_hien: "kmc:lead_sla" }],
    dau_ra: [{ ten: "Lead có giai đoạn, người phụ trách, bước tiếp theo", noi_luu: "leads" }, { ten: "Nhật ký lead", noi_luu: "lead_events" }, { ten: "Báo giá", noi_luu: "quotes" }],
    loi: [
      { loi: "Chưa có tài khoản Sales phù hợp tỉnh", thu_lai: 0, bao: "CEO", xu_ly: "Giao Sales trưởng/CEO (pickSalesOwner fallback)" },
      { loi: "Lead trùng", thu_lai: 0, bao: "Sales phụ trách", xu_ly: "Gộp theo dedupe_key, ghi lead_events" },
      { loi: "Webhook lead lỗi dữ liệu", thu_lai: 0, bao: "CEO", xu_ly: "Ghi dead_letters, xử lý tay" },
    ],
  },
  "SOP-07": {
    kich_hoat: ["kmc:ads_cycle", "ev:E-NGAN-SACH-80", "pc:R-SOP07-TUAN"],
    raci: { lam: "Code (đặt chỗ, chặn trần); A01 (đối soát, đề xuất)", kiem: "A12", duyet: "CEO (mọi thay đổi trần)", thong_bao: ["CEO"] },
    quyen: [
      { viec: "Nâng trần quảng cáo/AI", muc: "cam", kiem_soat: "approvals:ceo" },
      { viec: "Gọi AI trả phí khi chưa có trần/giá", muc: "cam", kiem_soat: "ai:fail_closed" },
      { viec: "Chi AI vượt trần ngày", muc: "cam", kiem_soat: "ai:dat_cho_ngan_sach" },
      { viec: "Chi quảng cáo vượt trần", muc: "cam", kiem_soat: "ads:tran_thang" },
      { viec: "Đề xuất chuyển ngân sách giữa kênh", muc: "xin_duyet", kiem_soat: "ads:phieu_ceo" },
    ],
    cong_cu: ["xem_quang_cao", "xem_viec", "tao_nhiem_vu", "xin_kiem_soat", "xin_ceo_quyet", "kmc:adsCycle"],
    kpi: [
      { ten: "Số ngày vượt trần ngày (Google + Facebook, 30 ngày)", don_vi: "ngày", muc_tieu: "0",
        sql: `select count(*) gia_tri from (select a.platform, a.date, sum(a.spend_vnd) chi, (select b.limit_amount from kmc.budgets b where b.scope = 'ads:' || a.platform || ':day' and b.approved_by is not null and b.period_start <= a.date order by b.period_start desc limit 1) tran
                from kmc.ad_daily a where a.level = 'campaign' and a.date > ${ICT} - 30 group by a.platform, a.date) x where tran is not null and chi > tran` },
      { ten: "Chi AI trả phí tháng này / trần tháng", don_vi: "%", muc_tieu: "≤ 100%",
        sql: `select round(100.0 * (select coalesce(sum(cost_vnd), 0) from kmc.llm_calls where created_at >= date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh')
                / nullif((select limit_amount from kmc.budgets where scope = 'ai:month' and approved_by is not null and period_start = kmc.budget_period('ai:month')), 0), 1) gia_tri` },
      { ten: "Chi quảng cáo tháng / trần tháng (lớn nhất 2 nền tảng)", don_vi: "%", muc_tieu: "≤ 100%",
        sql: `select max(round(100.0 * spent_month / nullif(cap_month, 0), 1)) gia_tri from kmc.v4_ads_budget_status` },
    ],
    sla: [{ viec: "Xử lý cảnh báo 80% trần", han_phut: 240, phat_hien: "ev:E-NGAN-SACH-80" }, { viec: "Dừng khi chạm trần tháng", han_phut: 30, phat_hien: "ads:tran_thang" }],
    dau_ra: [{ ten: "Báo cáo chi phí tuần (nhiệm vụ SOP-07)", noi_luu: "work_items" }, { ten: "Sổ chi AI", noi_luu: "llm_calls" }, { ten: "Trần và chi quảng cáo", noi_luu: "v4_ads_budget_status" }],
    loi: [
      { loi: "Số chi nền tảng chưa đồng bộ", thu_lai: 0, bao: "A01", xu_ly: "Ghi 'chưa xác định' + mốc synced_at, không thay bằng 0" },
      { loi: "Vượt trần ngày do nền tảng chi dồn", thu_lai: 0, bao: "CEO", xu_ly: "Báo số vượt, không tăng trần, theo dõi trần tháng" },
      { loi: "Thiếu số quota gói Max", thu_lai: 0, bao: "CEO", xu_ly: "Ghi 'chưa xác định' (tokens_not_reported)" },
    ],
  },
};
