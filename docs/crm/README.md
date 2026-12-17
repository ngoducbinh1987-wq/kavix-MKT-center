# CRM khách hàng + AI chăm sóc (KMC 4.1)

Branch `claude/project-thread-02vxmf`. Migration `db/migrations/0080_crm_customer_care.sql` (rollback `db/rollback/0080_down.sql`). Quyết định D41-12..D41-15 (`docs/v41/DECISIONS.md`).

## 1. Nguyên tắc
- Không hệ thống/agent mới: hồ sơ = `kmc.leads`; tin nhắn = `sales_conversations/sales_messages` (Messenger + Zalo ZaChat); gửi = `submitDraft → approveMessage → queueSend → dispatchSalesMessage` (cổng `kmc.sales_assert_sendable`); AI = `generateStructured` (ngân sách A01S); lịch = `salesTick` (cron mỗi phút) gọi `careTick`.
- AI chỉ gọi khi khách đến hạn chăm sóc ở chế độ AI soạn/tự gửi, hoặc Sales bấm "Phân tích lại bằng AI" khi có tin mới. Còn lại tính bằng code (0 đ).

## 2. Mã nguồn
| Tệp | Vai trò |
|---|---|
| `src/crm/care/policy.ts` | Luật thuần: nhóm khách, chu kỳ, chọn kênh, xin SĐT, dịp lễ, chủ đề, chống lặp, mẫu tin |
| `src/crm/care/engine.ts` | Đồng bộ trạng thái liên hệ, đóng việc, lập kế hoạch, AI soạn, `careTick`, `refreshSummary` |
| `src/crm/care/hint.ts` | Gợi ý xin SĐT / chuyển Zalo đưa vào Sales AI (`cham_soc`) |
| `src/crm/access.ts` | Phạm vi xem: Sales chỉ khách mình; CEO/admin/trưởng Sales xem tất cả |
| `src/crm/customers.ts` | Sửa hồ sơ, chế độ, Zalo, giao Sales, ghi liên hệ, gộp/tách trùng, dòng thời gian, bảng điều hành |
| `src/app/actions/crm.ts` | Server action (kiểm quyền phía server) |
| `src/crm/screen.ts` | Màn hình "Điều hành khách hàng": nhóm giai đoạn, lọc nhanh, lọc/sắp xếp, tổng hợp theo Sales, `loadRows` (theo quyền) |
| `src/core/crm/score.ts` + `rescoreLeads` (`src/core/engine/engine.ts`) | Chấm điểm khách lead-v2 (quy tắc, 0 đ) |
| `src/components/ScoreCard.tsx` | Thẻ điểm: tổng, hạng, từng nhóm + lý do, thông tin còn thiếu |
| `/crm/leads` (+ `drawer.tsx`, `enhance.tsx`, `export/route.ts`) | One-Screen V2 (17/12, `docs/crm/V2_ONESCREEN.md`): 5 KPI, giai đoạn + hiệu quả Sales, lọc nhanh + Bộ lọc nâng cao, bảng 9 cột tiêu đề cố định, ngăn chi tiết 4 tab (Hồ sơ 360° · Lịch sử · Chăm sóc · Cơ hội), xuất CSV |
| `/crm/leads/[id]`, `/crm/care` | Trang hồ sơ đầy đủ (nhắn khách, gộp trùng), bảng điều hành + việc + trùng hồ sơ |

## 3. Chu kỳ mặc định (ngày)
Mới 1–2 · Đã báo giá 3–5 · Đàm phán 2–3 · Chưa có nhu cầu 14–30 · Thân thiết 15–30 · Khách cũ 30–60. Khách vừa phản hồi → mức thấp; càng nhiều lần không phản hồi càng giãn; sau 4 lần im lặng → việc "xem lại" cho Sales. Sales/CEO có thể đặt chu kỳ riêng; AI gợi ý được kẹp trong [min, 2×max]. Ghi đè bằng `org_settings.sales_ai.care_cycles`.

## 4. Chọn kênh
1. Ngừng: khách xin ngừng, chế độ tạm dừng, Sales tiếp quản, đã thua/đã gộp.
2. Zalo đã kết nối → soạn tin Zalo, Sales gửi từ điện thoại; dừng chăm sóc Facebook.
3. Có SĐT, chưa xác minh/đồng ý → việc "xin đồng ý chuyển Zalo"; đã đồng ý → AI soạn lời mời kết bạn, Sales gửi (không có API Zalo cá nhân chính thức).
4. Chưa có SĐT → Messenger trong 24 giờ (AI xin số khéo, tối đa 2 lần, cách ≥7 ngày, dừng khi khách từ chối). Ngoài 24 giờ → "Chờ khách nhắn lại", không nhắn trái chính sách.
5. Zalo không liên lạc được → việc gọi điện cho Sales.

## 5. Chế độ mỗi khách
`remind` (mặc định, AI nhắc + mẫu tin) · `approve` (AI soạn, Sales/CEO duyệt rồi gửi qua outbox) · `auto` (chỉ CEO đặt + công tắc `care_auto_send`; vẫn qua mọi cổng gửi) · `paused`. Trigger `lead_care_guard` chặn máy nâng chế độ, chặn sửa đồng ý Zalo không do người, ghi `audit_logs`.

## 6. Công tắc (CEO, trang `/crm/care`)
`sales_ai.care_enabled` (mặc định bật: tạo việc, 0 đ) · `care_ai` (mặc định tắt) · `care_auto_send` (mặc định tắt) · `care_max_per_tick` (10).

## 6b. Chấm điểm khách (lead-v2, 15/12/2026)
Tính bằng code, 0 đ, lưu `leads.lead_score` + `score_breakdown` (giữ khóa `classify`). Tối đa 100 (cộng các nhóm rồi kẹp 0–100):
- Nhu cầu mua ≤35: nguồn (RFQ/xin mẫu 28, dự án 24, đăng ký đại lý 22, nhập tay 14, nhắn tin 8) + giai đoạn (đã báo giá +6, mẫu +8, đàm phán/thắng +10) + có dự án, số lượng, hạn cần, giá trị dự kiến, đã có đơn.
- Phù hợp ≤25: sản phẩm (F120 10, khác 6), tỉnh mục tiêu 8 / khác 3, loại khách (Nhà thầu PCCC 7, Tư vấn/Chủ đầu tư 6, M&E/đại lý/NPP 5).
- Tương tác ≤25: lần khách liên hệ gần nhất (≤3 ngày 15 … ≤30 ngày 3), số tin khách nhắn, đã kết nối Zalo +4.
- Thông tin liên hệ ≤15: SĐT 7, email 3, công ty 2, chức vụ 1, nhu cầu rõ 2.
- Đánh giá Sales: tiềm năng cao +8 / thấp −8. Trừ: ≥4 lần chăm sóc không phản hồi −10; thua ≤15; xin ngừng ≤10.
- Hạng: **A ≥70 (ưu tiên)**, **B 45–69 (tiềm năng)**, **C <45 (theo dõi)**. Thẻ điểm ghi lý do từng nhóm và thông tin còn thiếu để Sales bổ sung.
- Chấm lại: ngay khi sửa hồ sơ/giai đoạn/Zalo; mỗi lượt `careTick` chấm khách vừa đổi, khách theo luật cũ và khách quá 1 ngày (≤1000/lượt).
- Loại khách (migration 0081): thêm `nha_thau_pccc`, `nha_thau_me`; `nha_thau` cũ hiển thị "Nhà thầu (chưa rõ PCCC/M&E)" để Sales phân loại lại.

## 7. Kiểm thử
`npx vitest run tests/crm_care.test.ts` (20 ca: luật, lịch, kênh, 24h, chờ khách, im lặng, ngừng liên hệ, AI soạn→duyệt→gửi, chống lặp, AI tắt, Sales tiếp quản, tự gửi + kill switch, Zalo đồng ý/kết nối, xin SĐT, quyền, gộp/tách, khóa bảng việc, bảng điều hành, cache tóm tắt). `tests/crm_score.test.ts` (11 ca: điểm, hạng, thiếu thông tin, chấm lại giữ `classify`, loại khách, lọc/tổng hợp theo ngày VN, phạm vi Sales).

## 8. Khi áp production
1. Sao lưu, áp 0080 + ghi `kmc_meta.migrations`.
2. Lượt cron đầu tạo việc cho khách đến hạn (production 15/12: 46 khách, phần lớn giao CEO) → thông báo tổng hợp mỗi Sales/ngày.
3. Giữ `care_auto_send` tắt tới khi Meta duyệt `pages_messaging` và thử xong.
4. Màn hình mới + chấm điểm: áp 0081 + ghi `kmc_meta.migrations` trước khi gộp code (form loại khách cần ràng buộc mới); lượt cron sau đó tự chấm lại toàn bộ khách theo lead-v2.
