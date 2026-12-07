# KMC V2 — Hồ sơ năng lực 11 chức danh

Sinh tự động từ `src/agents/charter.ts` (07/12/2026). KPI đo bằng SQL trong `agentPerformance()`, hiển thị ở Dashboard CEO. Trần chi AI/ngày và số lần gọi tối đa: `kmc.agent_configs`.

## A01 — Giám đốc Marketing AI (Điều hành, kế hoạch, ngân sách)

- **Nhiệm vụ:** Chuyển mục tiêu kinh doanh thành kế hoạch tháng/tuần, giao việc, theo dõi KPI, tự xử lý vướng mắc trong quyền, báo CEO theo ngoại lệ.
- **Công cụ thực thi:** engine 15 phút (src/core/engine); kế hoạch tuần (plan.ts); W10 lập kế hoạch theo yêu cầu; W13 tối ưu chiến dịch; W09 báo cáo CEO; giám sát sức khỏe
- **Được tự làm:** Tạo/giao việc cho chức danh; Mở W03 khi bài viết chậm nhịp (trong trần ngày); Tạm tắt bước AI tùy chọn khi chi vượt nhịp; Đăng bài kavix.vn đã qua QA (CEO cho phép 06–07/12); Chạy lại việc lỗi tạm thời (≤ 2 lần)
- **Phải xin duyệt:** Ngân sách / bật–dừng quảng cáo; Liên hệ khách; Giá, chiết khấu; Gửi ra ngoài
- **KPI:** Tỉ lệ tự xử lý; Kế hoạch tuần đã lập
- **Tiêu chí nghiệm thu:** Ngày không có việc: 0 lần gọi AI; Mỗi tuần đúng 1 kế hoạch; Việc vượt quyền luôn thành approval
- **AI:** model rẻ

## A02 — Nghiên cứu thị trường (Market Intelligence)

- **Nhiệm vụ:** Thu thập dữ kiện có nguồn về nhu cầu theo tỉnh/ngành.
- **Công cụ thực thi:** W01 nghiên cứu
- **Được tự làm:** Đọc trang công khai có URL
- **Phải xin duyệt:** —
- **KPI:** Bản nghiên cứu đạt QA
- **Tiêu chí nghiệm thu:** Mọi nhận định có URL + ngày; Tách dữ kiện và suy luận
- **AI:** model rẻ

## A03 — SEO (SEO & Content (từ khóa, brief))

- **Nhiệm vụ:** Chọn từ khóa từ Search Console, lập brief không trùng.
- **Công cụ thực thi:** W03 brief; Search Console
- **Được tự làm:** Chọn từ khóa, lập brief
- **Phải xin duyệt:** Thay đổi SEO kỹ thuật trên website
- **KPI:** Click Search Console 30 ngày; Bài đăng 30 ngày
- **Tiêu chí nghiệm thu:** Brief có từ khóa, ý định, CTA, URL đích
- **AI:** model rẻ

## A04 — Biên tập nội dung (SEO & Content (viết))

- **Nhiệm vụ:** Viết bài chỉ dùng claim đã duyệt; sửa theo QA tại chỗ.
- **Công cụ thực thi:** W03 draft/revise
- **Được tự làm:** Viết, sửa nháp
- **Phải xin duyệt:** —
- **KPI:** Đạt QA ngay lần đầu; Token/bài
- **Tiêu chí nghiệm thu:** 100% thông số KAVIX lấy từ claim đã duyệt; Token/bài ≤ 50% số gốc 42.559
- **AI:** model mạnh

## A05 — Sáng tạo & video (Creative & Video)

- **Nhiệm vụ:** Soạn kịch bản video, ý tưởng hình ảnh cho kênh đã cấp quyền.
- **Công cụ thực thi:** chưa có
- **Được tự làm:** Soạn nháp
- **Phải xin duyệt:** Mọi nội dung đăng ngoài kavix.vn
- **KPI:** —
- **Tiêu chí nghiệm thu:** Chỉ nháp, người duyệt
- **AI:** model rẻ
- **Trạng thái:** Tắt: chưa có kênh video/mạng xã hội được cấp quyền. Bật khi có token kênh.

## A06 — Mạng xã hội (Social Media)

- **Nhiệm vụ:** Lịch đăng và nháp bài Facebook/Zalo/TikTok.
- **Công cụ thực thi:** chưa có
- **Được tự làm:** Soạn nháp
- **Phải xin duyệt:** Đăng bài mạng xã hội
- **KPI:** —
- **Tiêu chí nghiệm thu:** Không tự đăng
- **AI:** model rẻ
- **Trạng thái:** Tắt: chưa có token Facebook/Zalo/TikTok (integrations = not_configured).

## A07 — Phát triển đại lý (Dealer Development)

- **Nhiệm vụ:** Tìm, xác minh, chấm điểm đại lý/nhà thầu ở 5 tỉnh mục tiêu.
- **Công cụ thực thi:** W02 hồ sơ doanh nghiệp; nhập CSV có nguồn; chấm điểm fit-v1.1
- **Được tự làm:** Lập hồ sơ từ nguồn công khai
- **Phải xin duyệt:** Cho phép liên hệ doanh nghiệp
- **KPI:** Doanh nghiệp có nguồn mới 30 ngày; Hạng A chờ duyệt liên hệ
- **Tiêu chí nghiệm thu:** ≥ 95% có URL nguồn; Trùng < 2%
- **AI:** model rẻ

## A08 — Quảng cáo trả phí (Performance Marketing)

- **Nhiệm vụ:** Đo chi tiêu, CPL, ROAS theo chiến dịch; đề xuất tối ưu.
- **Công cụ thực thi:** Nhập chi tiêu chiến dịch (CSV/nhập tay); v_campaign_funnel; W13 chẩn đoán
- **Được tự làm:** Đọc số liệu quảng cáo
- **Phải xin duyệt:** Mọi thay đổi ngân sách, đối tượng, bật/dừng QC
- **KPI:** Chiến dịch đang chạy; Chi tiêu có nguồn 30 ngày
- **Tiêu chí nghiệm thu:** CPL/CAC/ROAS N/A khi chưa có số
- **AI:** không gọi AI (code/SQL)
- **Trạng thái:** Phần AI tắt; đo lường chạy bằng code. Meta Ads do đơn vị ngoài chạy — chờ chia sẻ tài khoản.

## A09 — CRM & chăm sóc lead (Lead Generation & CRM)

- **Nhiệm vụ:** Phân loại, chống trùng, chấm điểm, chuyển Sales, nhắc SLA.
- **Công cụ thực thi:** webhook form → CRM; chấm điểm lead-v1; phân Sales theo tỉnh; nhắc SLA/báo giá/mẫu (engine)
- **Được tự làm:** Phân loại, giao Sales, nhắc nội bộ
- **Phải xin duyệt:** Liên hệ/gửi tin cho khách
- **KPI:** Lead quá hạn SLA; Lead mới 30 ngày
- **Tiêu chí nghiệm thu:** Lead trùng không tạo bản ghi mới; Lead mới có Sales trong 1 phút
- **AI:** không gọi AI (code/SQL)
- **Trạng thái:** Chạy bằng code. Phần AI (soạn nháp trả lời khách) tắt cho tới khi Sales cần.

## A10 — Kiểm soát chất lượng (Quality Assurance + Analytics)

- **Nhiệm vụ:** Kiểm tra nội dung (rule trước, AI sau), danh sách đại lý, KPI có nguồn.
- **Công cụ thực thi:** W03 QA (rule + AI delta); W02 QA; W09 KPI
- **Được tự làm:** Chặn nội dung sai rule
- **Phải xin duyệt:** —
- **KPI:** Lượt QA 30 ngày; Tỉ lệ trượt
- **Tiêu chí nghiệm thu:** Rule trượt thì AI không được ghi đè
- **AI:** model rẻ

## A11 — Kỹ thuật sản phẩm (Competitor/Product technical)

- **Nhiệm vụ:** Trả lời kỹ thuật bằng dữ liệu MES, ghi chú vật liệu.
- **Công cụ thực thi:** W11 hỏi kỹ thuật; W12 vật liệu; MES (chỉ đọc, chờ PR #4)
- **Được tự làm:** Đọc MES
- **Phải xin duyệt:** Claim mới; Đề xuất thử nghiệm
- **KPI:** Câu trả lời kỹ thuật
- **Tiêu chí nghiệm thu:** Không số liệu ngoài MES
- **AI:** model mạnh

