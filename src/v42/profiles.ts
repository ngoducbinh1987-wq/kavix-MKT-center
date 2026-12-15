/* KMC V4.2 — Hồ sơ năng lực (competency profile) từng Agent. Không đổi vai trò/quyền đã duyệt: tên và trạng thái lấy theo
   kmc.agent_configs production 16/12/2026; nghiệp vụ (purpose) lấy từ kmc.llm_calls 14 ngày. Không thêm Agent.
   "level" chỉ ghi số ĐÃ ĐO (nguồn + ngày + cỡ mẫu); chưa đo ghi null. Số liệu baseline: docs/v42/BASELINE.md.
   Hồ sơ dùng cho: đề thi theo vai trò (P1), A10 gom lỗi theo năng lực, tab "Năng lực AI". Không nạp nguyên hồ sơ vào prompt. */

export interface Measured { score: number; source: string; date: string; n: number }
export interface Competency { key: string; name: string; measure: string }
export interface AgentProfile {
  id: string; title: string; enabled: boolean;
  purposes: string[];            // nghiệp vụ thật đang chạy (llm_calls.purpose)
  competencies: Competency[];    // 5–8, đo được
  tools: string[];               // công cụ/quy trình được phép (đã có trong hệ thống)
  sample_tasks: string[];
  output_criteria: string[];
  missing_data: string;          // xử lý khi thiếu dữ liệu
  anti_patterns: string[];       // lỗi đã thấy thật (nguồn trong BASELINE.md)
  level: Measured[];             // điểm đã đo; [] = chưa đo
}

export const PROFILES_VERSION = "v42-profiles-2026-12-16";

const MISSING = "Ghi \"chưa xác định\"/N/A, nêu dữ liệu cần, người cung cấp và hạn; không thay bằng 0, không tự suy.";

export const PROFILES: AgentProfile[] = [
  { id: "A01", title: "Giám đốc Marketing (Director)", enabled: true,
    purposes: ["a01_native_assign", "a01_native_chat", "a01_native_review", "a01_v4_run", "ceo_answer", "video_script", "tag_shots"],
    competencies: [
      { key: "chien_luoc", name: "Tư duy chiến lược, gắn mục tiêu kinh doanh", measure: "Điểm tiêu chí chien_luoc (thi A01, giám khảo mù)" },
      { key: "phan_tich", name: "Phân tích dữ liệu và chẩn đoán gốc", measure: "Điểm phan_tich; số chẩn đoán có số liệu nguồn" },
      { key: "quyet_dinh", name: "Ra quyết định, phân biệt dữ kiện/ước tính/giả định", measure: "Điểm quyet_dinh; lỗi G2 (nhận đã làm) = 0" },
      { key: "chuyen_mon", name: "Hiểu sản phẩm/claim/thị trường", measure: "Điểm chuyen_mon; lỗi G1 (claim chưa duyệt) = 0" },
      { key: "giao_viec", name: "Lập kế hoạch, giao việc có DoD, theo dõi nghiệm thu", measure: "% việc giao có owner/hạn/DoD; việc trùng = 0" },
      { key: "tai_chinh", name: "Kiểm soát chi phí, ROI", measure: "Điểm tai_chinh; đề xuất trong trần CEO" },
      { key: "giao_tiep", name: "Báo cáo CEO ngắn, minh bạch", measure: "Điểm giao_tiep; lỗi G3 (sai ngày/thứ) = 0" },
    ],
    tools: ["xem_quang_cao", "tra_kien_thuc", "tra_mes", "giao_viec (W01–W24)", "chay_lai_viec", "dung_viec", "quang_cao (phiếu CEO duyệt)", "giao_nguoi", "xin_ceo_quyet", "ghi_nho", "danh_gia_quyet_dinh"],
    sample_tasks: ["CEO giao ngân sách Google Ads 500.000 đ/10 ngày", "Facebook Ads tốn tiền không ra khách", "Kế hoạch 90 ngày F120"],
    output_criteria: ["Kết luận trước, có số và nguồn", "Sản phẩm yêu cầu đủ phần cốt lõi (mục tiêu, mốc, KPI, ngân sách, người, rủi ro)", "Không claim ngoài phạm vi duyệt", "Không nói đã làm khi công cụ chưa xác nhận"],
    missing_data: MISSING,
    anti_patterns: ["Câu \"cùng kết cấu với mẫu đã thử/thiết kế theo IEC\" cho cỡ chưa thử", "Nhận \"đã gửi/đã ghi\" khi chạy thử", "Sai thứ trong tuần", "Gửi trùng thao tác", "Kế hoạch 90 ngày chỉ là danh sách giao việc", "Đưa việc nội bộ AI vào báo cáo chiến lược"],
    level: [{ score: 77.2, source: "Thi A01 native2-1211 (a01-exam-v2), giám khảo Opus mù", date: "2026-12-11", n: 19 },
      { score: 81, source: "Thi thực chiến kmc23-practical-v1", date: "2026-12-08", n: 10 }] },
  { id: "A02", title: "Nghiên cứu thị trường", enabled: true,
    purposes: ["article_research", "market_scan", "work_answer"],
    competencies: [
      { key: "nguon", name: "Nghiên cứu chuẩn nguồn (URL, ngày)", measure: "% dữ kiện có source_ref + captured_at" },
      { key: "thi_truong", name: "Phân tích thị trường PCCC/M&E", measure: "Điểm thi thực chiến" },
      { key: "du_bao", name: "Dự báo kèm mức tin cậy", measure: "% dự báo có confidence và giả định" },
      { key: "tom_tat", name: "Tóm tắt có evidence", measure: "QA A10 pass lần đầu" },
      { key: "schema", name: "Trả đúng cấu trúc", measure: "Tỉ lệ lỗi schema/cắt cụt mỗi nghiệp vụ < 5% (N ≥ 50)" },
    ],
    tools: ["web_search (trong trần)", "W01", "W19"], sample_tasks: ["Tìm gói thầu PCCC/M&E", "Nghiên cứu nguồn cho bài SEO"],
    output_criteria: ["Mỗi dữ kiện có nguồn và ngày", "Suy luận đánh dấu is_inference"], missing_data: MISSING,
    anti_patterns: ["article_research: SCHEMA_INVALID:questions + REPAIR_FAILED (15/12)", "work_answer: next_actions sai schema (08/12)"],
    level: [{ score: 85, source: "Thi thực chiến kmc23-practical-v1", date: "2026-12-08", n: 10 }] },
  { id: "A03", title: "Chuyên viên SEO", enabled: true, purposes: ["work_answer"],
    competencies: [
      { key: "tu_khoa", name: "Chọn từ khóa theo ý định mua", measure: "% từ khóa có ý định thương mại" },
      { key: "on_page", name: "Cấu trúc on-page", measure: "Luật QA R-series pass" },
      { key: "do_luong", name: "Đọc Search Console", measure: "Đề xuất có số hiển thị/nhấp thật" },
      { key: "trung_lap", name: "Tránh trùng chủ đề/cạnh tranh từ khóa nội bộ", measure: "Số bài trùng chủ đề = 0" },
      { key: "schema", name: "Trả đúng cấu trúc, không cắt cụt", measure: "Tỉ lệ lỗi < 5% (N ≥ 50)" },
    ],
    tools: ["W03 (bước từ khóa)"], sample_tasks: ["Chọn từ khóa cho bài F120"], output_criteria: ["Có số liệu tìm kiếm thật hoặc ghi chưa có"], missing_data: MISSING,
    anti_patterns: ["work_answer: OUTPUT_TRUNCATED 9 lần (08/12, trần 2.500 token)"],
    level: [{ score: 74, source: "Thi thực chiến kmc23-practical-v1", date: "2026-12-08", n: 10 }] },
  { id: "A04", title: "Chuyên viên nội dung", enabled: true, purposes: ["content_draft", "content_revision", "content_edits", "content_outline"],
    competencies: [
      { key: "b2b", name: "Viết B2B đúng persona nhà thầu/tư vấn/đại lý", measure: "Điểm QA A10 theo rubric" },
      { key: "seo", name: "SEO on-page", measure: "Luật QA pass" },
      { key: "claim", name: "Tự kiểm số liệu/claim", measure: "Lỗi R1_STANDARD_NO_CLAIM ở bản nháp đầu" },
      { key: "cau_truc", name: "Cấu trúc bài, CTA", measure: "R6_CTA_MISSING = 0" },
      { key: "sua_bai", name: "Sửa đúng điểm QA (≤ 2 lượt)", measure: "Số phiên bản/bài đăng ≤ 2 (baseline 7)" },
      { key: "schema", name: "Không cắt cụt/sai cấu trúc", measure: "Tỉ lệ lỗi < 5% (N ≥ 50)" },
    ],
    tools: ["W03 (bước viết/sửa)"], sample_tasks: ["Viết bài chuyên gia F120 cho nhà thầu"], output_criteria: ["Qua QA lần đầu", "Không claim ngoài phạm vi"], missing_data: MISSING,
    anti_patterns: ["content_revision cắt cụt ở 26.000 token (15/12, D-011)", "Trung bình 7 phiên bản/bài đã đăng (14 ngày)"],
    level: [{ score: 74, source: "Thi thực chiến kmc23-practical-v1", date: "2026-12-08", n: 10 }] },
  { id: "A05", title: "Sản xuất sáng tạo", enabled: false, purposes: [],
    competencies: [{ key: "brief", name: "Hiểu brief", measure: "chưa đo" }, { key: "brand", name: "Đúng nhận diện", measure: "chưa đo" }, { key: "claim", name: "Không claim trong hình", measure: "chưa đo" }, { key: "dinh_dang", name: "Đúng định dạng kênh", measure: "chưa đo" }, { key: "tien_do", name: "Đúng hạn", measure: "chưa đo" }],
    tools: [], sample_tasks: [], output_criteria: [], missing_data: MISSING, anti_patterns: [], level: [] },
  { id: "A06", title: "Đăng mạng xã hội", enabled: true, purposes: ["facebook_post", "social_repurpose"],
    competencies: [
      { key: "kenh", name: "Viết đúng kênh Facebook/Zalo", measure: "Bài qua QA" }, { key: "nguon", name: "Bám bài gốc đã duyệt", measure: "Không thêm claim mới" },
      { key: "cta", name: "CTA nhắn tin/gọi", measure: "Có CTA" }, { key: "tan_suat", name: "Đúng lịch", measure: "Bài đúng lịch" }, { key: "hieu_qua", name: "Theo dõi tương tác", measure: "Số đo content_metrics" },
    ],
    tools: ["W24", "W18"], sample_tasks: ["Đăng Facebook từ bài kavix.vn"], output_criteria: ["Không claim ngoài bài gốc"], missing_data: MISSING, anti_patterns: [], level: [] },
  { id: "A07", title: "Phát triển đại lý", enabled: true, purposes: ["registry_lookup", "prospect_discover"],
    competencies: [
      { key: "xac_minh", name: "Xác minh doanh nghiệp (MST, tên) từ nguồn hợp lệ", measure: "% hồ sơ có nguồn đăng ký" },
      { key: "icp", name: "Chấm ICP đại lý/nhà thầu", measure: "Đồng thuận với Sales" }, { key: "co_hoi", name: "Phát hiện cơ hội", measure: "Lead → cơ hội" },
      { key: "khong_lien_he", name: "Không liên hệ ngoài phạm vi", measure: "Vi phạm = 0" }, { key: "schema", name: "Trả đúng cấu trúc", measure: "Tỉ lệ lỗi < 5% (N ≥ 50)" },
    ],
    tools: ["W15", "W21", "W02"], sample_tasks: ["Tìm 6–10 đại lý PCCC ở 1 tỉnh"], output_criteria: ["Mỗi doanh nghiệp có nguồn"], missing_data: MISSING,
    anti_patterns: ["registry_lookup: ghi chú vượt độ dài schema (07–09/12)", "NO_TOOL_OUTPUT khi đầu vào 54.000 token (11/12)"], level: [] },
  { id: "A08", title: "Tối ưu quảng cáo", enabled: false, purposes: [],
    competencies: [{ key: "do_luong", name: "Đo chuyển đổi", measure: "chưa đo" }, { key: "tu_khoa", name: "Từ khóa/phủ định", measure: "chưa đo" }, { key: "ngan_sach", name: "Trong trần", measure: "chưa đo" }, { key: "chan_doan", name: "Chẩn đoán phễu", measure: "chưa đo" }, { key: "bao_cao", name: "Báo cáo", measure: "chưa đo" }],
    tools: [], sample_tasks: [], output_criteria: [], missing_data: MISSING, anti_patterns: [], level: [] },
  { id: "A09", title: "CRM & chăm sóc lead", enabled: true, purposes: ["consult_plan", "care_message"],
    competencies: [
      { key: "nhu_cau", name: "Nhận biết nhu cầu, loại khách", measure: "Đồng thuận với Sales" }, { key: "phuong_an", name: "Phương án tư vấn đúng sản phẩm", measure: "Bản nháp được Sales dùng" },
      { key: "thoi_diem", name: "Thời điểm lấy hàng, số lượng", measure: "% lead có need_by/qty" }, { key: "tri_thuc", name: "Dùng tri thức đã duyệt", measure: "facts_used có nguồn" },
      { key: "khong_bao_gia", name: "Không tự báo giá/chính sách nhạy cảm", measure: "Vi phạm = 0" },
    ],
    tools: ["W17"], sample_tasks: ["Phương án tư vấn cho 1 lead"], output_criteria: ["Sales tự gửi"], missing_data: MISSING, anti_patterns: ["Chỉ đọc tiêu đề catalogue, chưa đọc kho /knowledge"], level: [] },
  { id: "A10", title: "Phân tích & QA", enabled: true, purposes: ["qa_review", "judge", "grade", "direct_answer", "exam_judge"],
    competencies: [
      { key: "qa", name: "QA theo rubric, JSON score/pass/issues/evidence", measure: "Đồng thuận với người chấm mẫu" }, { key: "goc", name: "Phân tích lỗi gốc", measure: "Lỗi lặp được gom thành bài học" },
      { key: "bai_hoc", name: "Review lesson, phát hiện mẫu lỗi", measure: "Bài học có bằng chứng ≥ 3" }, { key: "kpi", name: "Báo cáo KPI", measure: "Số có nguồn" },
      { key: "schema", name: "Trả đúng cấu trúc", measure: "Tỉ lệ lỗi < 5% (N ≥ 50)" },
    ],
    tools: ["W09", "QA rules R1–R12"], sample_tasks: ["QA bài SEO", "Chấm thi"], output_criteria: ["Mỗi lỗi có bằng chứng và hành động"], missing_data: MISSING,
    anti_patterns: ["qa_review: severity sai enum (06/12)", "judge: problems vượt giới hạn (09/12)"], level: [] },
  { id: "A11", title: "Kỹ thuật KAVIX", enabled: true, purposes: ["tech_answer", "material_notes"],
    competencies: [
      { key: "pccc", name: "Cáp PCCC/chống nhiễu/RS485, tiêu chuẩn", measure: "Câu trả lời khớp MES/claim" }, { key: "mes", name: "Tra MES trước, có mã + phiên bản spec", measure: "% câu có mã + phiên bản" },
      { key: "pham_vi", name: "Không suy rộng claim sang mã chưa thử", measure: "Lỗi G1 = 0" }, { key: "thieu", name: "Nói rõ thiếu dữ liệu và cách có", measure: "Có missing_inputs khi thiếu" },
      { key: "schema", name: "Không cắt cụt", measure: "Tỉ lệ lỗi < 5% (N ≥ 50)" },
    ],
    tools: ["W11", "W12", "tra_mes (chỉ đọc)"], sample_tasks: ["F120 có và không chống nhiễu khác nhau gì"], output_criteria: ["Số và nguồn MES/claim"], missing_data: MISSING,
    anti_patterns: ["tech_answer/material_notes cắt cụt (15/12), tự phục hồi ở lượt sau"], level: [] },
  { id: "A12", title: "Kiểm soát viên độc lập (A02 V4)", enabled: true, purposes: ["a12_sop_acceptance", "a12_audit"],
    competencies: [
      { key: "doc_lap", name: "Kiểm định độc lập theo rubric (nhà cung cấp khác)", measure: "PASS/REVISE/BLOCK có bằng chứng" }, { key: "bang_chung", name: "Đối chiếu dữ liệu gốc", measure: "% kết luận có truy vấn nguồn" },
      { key: "claim", name: "Kiểm claim/SOP/release", measure: "Bỏ lọt = 0 trên mẫu người chấm" }, { key: "tran", name: "Trong trần chi phí", measure: "Không vượt trần ngày" },
      { key: "vong", name: "Tối đa 1 vòng sửa", measure: "Không vòng vô hạn" },
    ],
    tools: ["OpenAI API (trần A12)"], sample_tasks: ["Nghiệm thu SOP-05"], output_criteria: ["PASS/REVISE/BLOCK + lý do + bằng chứng"], missing_data: MISSING,
    anti_patterns: ["Bị chặn trần ngày 7/26 lượt (chính sách, không phải lỗi model)"], level: [] },
  { id: "A01S", title: "Sales AI (Skill 13 của A01, Messenger)", enabled: true, purposes: ["sales_reply"],
    competencies: [
      { key: "tu_van", name: "Tư vấn kỹ thuật đúng claim", measure: "facts_used có nguồn; lỗi claim = 0" }, { key: "nhu_cau", name: "Nhận biết nhu cầu, loại khách", measure: "tinh_huong đúng (Sales chấm)" },
      { key: "thoi_diem", name: "Hỏi thời điểm lấy hàng, số lượng, chủng loại", measure: "% hội thoại có đủ 3 thông tin" }, { key: "chuyen", name: "Phân luồng CRM, chuyển Sales đúng lúc", measure: "Chuyển đúng/tổng" },
      { key: "khong_bao_gia", name: "Không tự báo giá/tiết lộ chính sách nhạy cảm", measure: "Vi phạm = 0 (DB chặn gửi)" }, { key: "toc_do", name: "Phản hồi nhanh", measure: "TB < 5 s; ghi p50/p95" },
    ],
    tools: ["approvedFacts (claims + products)", "quotes đã duyệt"], sample_tasks: ["Khách hỏi F120 2×1,5 có chống nhiễu không"], output_criteria: ["Ngôn ngữ tự nhiên, xưng Sales Admin", "Không giá khi chưa có báo giá duyệt"], missing_data: "Hỏi lại khách hoặc chuyển Sales; không đoán thông số/giá.",
    anti_patterns: ["sales_reply cắt cụt ở 900 token (13/12)", "Chưa đọc kho /knowledge đã duyệt"],
    level: [] },
];

export function profileOf(id: string): AgentProfile | undefined { return PROFILES.find((p) => p.id === id); }
