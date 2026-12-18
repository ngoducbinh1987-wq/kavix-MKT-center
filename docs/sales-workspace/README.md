# Sales Workspace (/sales) — nâng cấp UI/UX

Branch `claude/project-thread-2tmqx7`. Đặc tả: `KMC_Sales_Workspace_Claude_Code_Prompt.md` (CEO gửi 17/12/2026), mẫu tham chiếu `KMC_Sales_Workspace_Prototype.html` (chỉ tham khảo bố cục, không dùng dữ liệu mẫu).
Không thêm bảng, migration, agent hay lượt gọi AI. Không gửi tin thật, không tạo báo giá thật.

## 1. Đã làm

**P0 — an toàn nghiệp vụ**
- Lỗi gốc (tái hiện được): `submitDraft(handover)` chuyển hội thoại sang `human` nhưng vẫn giữ nháp AI `pending_approval`; trang cũ vẫn hiện nút "Duyệt", duyệt xong tin kẹt ở `approved` với lý do `SALES_HUMAN_OWNS` (DB chặn gửi).
- Sửa ở server: `approveMessage` (src/v41/inbox.ts) từ chối ngay (409) khi hội thoại `human` + nháp `sales_ai`, `paused`, hoặc khách `opted_out`. Không tạo outbox, nháp giữ nguyên `pending_approval` để Sales bỏ hoặc chép nội dung.
- Sửa ở giao diện: `src/v41/workspace_rules.ts` tính lý do chặn (cứng/mềm) cho nháp và khung soạn. Bị chặn cứng thì không có nút Duyệt / ô Gửi; thay bằng lời giải thích + "Chép vào khung soạn" + "Bỏ nháp".
- Chuẩn hóa KPI/trạng thái (bảng mục 3). Ô cũ "Cần Sales tiếp quản" thực chất đếm mọi hội thoại `human` → đổi tên "Sales đang giữ"; thêm "Cần Sales nhận" = `human` và chưa có người phụ trách.

**P1 — bố cục một màn hình**
- Đầu trang: AI soạn nháp (CEO bật/tắt) · Nick Zalo (CEO/quản trị) · Mở CRM.
- 6 KPI có kỳ + định nghĩa (tooltip), dải tóm tắt nhỏ, "Chi tiết chỉ số" giữ đủ 17 ô cũ (+ "Cần Sales nhận").
- 3 ngăn: hàng đợi (~30%) · hội thoại (~46%) · hồ sơ khách (~24%).
- Hàng đợi gộp 1 dòng/hội thoại (không lặp do join), tab Tất cả | Quá hạn | Chờ trả lời | Cần Sales nhận | Chờ duyệt có số đếm, tìm tên/công ty/SĐT, lọc kênh/phụ trách/chế độ/giai đoạn, sắp xếp; deep link `/sales?c=<id>` giữ nguyên.
- Hội thoại: tiêu đề + chế độ + nút đổi chế độ, tin theo ngày, nhãn trạng thái tin, nháp cũ thu gọn, khung soạn luôn hiện.
- Hồ sơ: người liên hệ, công ty, SĐT, loại khách, kênh, chế độ, phụ trách, nhu cầu, việc tiếp theo, hạng điểm; thiếu dữ liệu ghi "Chưa xác định", dữ liệu suy luận gắn nhãn "suy luận".

**P2 — hoàn thiện**
- Responsive: ≥1360px 3 ngăn; 900–1359px 2 ngăn + ngăn kéo hồ sơ (1 chạm, Esc đóng), thanh menu trái thu thành biểu tượng chỉ trên /sales; <900px danh sách → hội thoại → hồ sơ, nút quay lại giữ bộ lọc.
- Giữ nháp đang soạn theo từng khách (sessionStorage của trình duyệt, xóa khi gửi), Ctrl+Enter để gửi, "Tin mới ↓" khi đang đọc tin cũ.
- Tìm kiếm debounce 300 ms; chọn khách = 1 request điều hướng (tắt tải trước), không polling.

## 2. File

| Loại | File |
|---|---|
| Backend (P0) | `src/v41/inbox.ts` (chặn duyệt), `src/v41/dashboard.ts` (thêm `can_sales_nhan`) |
| Truy vấn mới (chỉ đọc) | `src/v41/workspace.ts` (hàng đợi, KPI, chi tiết 1 hội thoại), `src/v41/workspace_rules.ts` |
| Giao diện | `src/app/(app)/sales/page.tsx`, `src/components/sales/{workspace,summary,client}.tsx`, `src/components/sales/labels.ts`, `src/app/globals.css` (khối "Sales Workspace") |
| Sửa nhỏ | `src/app/actions/{sales,zalo}.ts` (quay về đúng hội thoại + bộ lọc), `src/components/ZaloConvPanel.tsx` (`insightsOnly`), `src/components/Nav.tsx` (title cho menu thu gọn) |
| Kiểm thử | `tests/sales_workspace.test.ts`, `tests/ui/sales_setup.ts`, `tests/ui/sales_workspace.ts` |

## 3. Bảng KPI / trạng thái (đã kiểm bằng test)

Sales đếm theo **hội thoại**, CRM đếm theo **khách (lead)** → số có thể chênh hợp lệ (1 khách nhiều kênh).

| Chỉ số | Định nghĩa | Nguồn |
|---|---|---|
| Hội thoại mới · 7 ngày | hội thoại tạo trong 7 ngày | sales_conversations.created_at |
| Cần Sales nhận | mode `human`, chưa có người phụ trách, chưa đóng, khách không ngừng liên hệ | sales_conversations |
| Sales đang giữ (phụ) | mọi hội thoại `human` chưa đóng | sales_conversations |
| Quá hạn | `next_action_at` < bây giờ, hoặc hạn chăm sóc CRM (`leads.next_care_at`) trước đầu ngày hôm nay giờ VN và chế độ chăm sóc không tạm dừng — cùng quy tắc trang CRM | sales_conversations + leads |
| Chờ trả lời | tin cuối là của khách, chưa có tin gửi đi sau đó; tin Meta tự động không tính đã trả lời | sales_messages |
| Tin chờ duyệt (+ bị chặn) | nháp `pending_approval` (+ `blocked`) | sales_messages |
| Báo giá gửi · 30 ngày (+ chờ duyệt) | quotes `sent/accepted`, `sent_at` 30 ngày; Sales chỉ thấy khách mình | quotes |
| Doanh số tháng | tổng `actual_revenue` đơn `confirmed` trong tháng (giờ VN) — cùng định nghĩa CRM; **chưa có đơn xác nhận nào → "Chưa xác định"** (không hiện 0) | orders |
| Chi phí Sales AI 30 ngày | chỉ CEO/quản trị thấy | sales_messages.ai_meta |

Tab "Chờ duyệt" = còn nháp chờ duyệt/bị chặn hoặc báo giá chờ duyệt. Số trên tab = số hàng hiển thị (E2E kiểm).

## 4. Kiểm thử (17/12/2026, DB Postgres cục bộ, dữ liệu giả lập)

- `npm test`: 733 đạt, 4 bỏ qua (59 file, sau khi gộp dev), gồm 13 test mới `tests/sales_workspace.test.ts`.
- `npm run lint`, `npm run typecheck`, `npm run secrets:scan`, `next build`: sạch.
- E2E trình duyệt thật (Chromium, bản build `next start`): **41/41 đạt** — `evidence/e2e-results.json`, ảnh `evidence/*.jpg`.
- Chưa kiểm: dữ liệu production, Zalo/Messenger thật, đọc màn hình (screen reader), hiệu năng với hàng nghìn hội thoại.

Chạy lại:
```
# DB kiểm thử (XÓA SẠCH DB trong DATABASE_URL)
DATABASE_URL=<db kiểm thử> APP_ENV=test npx tsx tests/ui/sales_setup.ts
DATABASE_URL=<db kiểm thử> npx next build && DATABASE_URL=<db kiểm thử> APP_ENV=dev WORKER_MODE=off npx next start -p 3100
BASE_URL=http://localhost:3100 CHROME=<đường dẫn chromium> UI_OUT=/tmp/ev npx tsx tests/ui/sales_workspace.ts
```
Tài khoản giả lập: ceo@test.vn, sales@test.vn, sales2@test.vn (mật khẩu kiểm thử trong `tests/helpers.ts`, chỉ dùng cho DB kiểm thử).

Kiểm tay: mở /sales → bấm từng tab, gõ tên/SĐT, chọn khách; mở khách "Sales tiếp quản" có nháp AI → không có nút Duyệt; gõ dở rồi chuyển khách và quay lại → nháp còn; thu cửa sổ còn 1024 px → "Hồ sơ khách" mở ngăn kéo; điện thoại → danh sách/hội thoại/quay lại.

## 5. Request / chi phí

- Không thêm lượt gọi AI (0 lượt). Không polling. Mở trang: 1 request; chọn khách: 1 request điều hướng (E2E đếm). Không tải trước hội thoại của các khách khác (chỉ tải chi tiết 1 hội thoại, tối đa 300 tin mới nhất).
- Chưa đo baseline trang cũ trước khi sửa → không đưa số so sánh.

## 6. Rubric (tự chấm dựa trên bằng chứng trên; cần CEO/A02 kiểm lại)

| Hạng mục | Tối đa | Điểm | Bằng chứng / trừ điểm |
|---|---:|---:|---|
| Tổ chức thông tin, KPI, bố cục | 20 | 19 | 1 màn hình ở 1366/1920/1024 (E2E). Trừ: dải tóm tắt + KPI hơi trùng ý |
| Tốc độ tác nghiệp | 20 | 18 | 1 chạm chọn khách, khung soạn luôn hiện, giữ nháp, Ctrl+Enter, chép nháp. Trừ: chưa có phím tắt di chuyển hàng đợi; mỗi lần chọn khách tải lại phía server |
| Quản trị, hồ sơ, bộ lọc | 25 | 23 | 5 tab + tìm kiếm + 5 bộ lọc, deep link, hồ sơ "Chưa xác định". Trừ: bộ lọc nâng cao nằm trong mục thu gọn; chưa có thao tác hàng loạt |
| Trực quan, responsive, a11y | 15 | 14 | 4 kích thước đạt, Esc/phím, nhãn aria. Trừ: chưa audit WCAG/độ tương phản chính thức |
| Đồng nhất KMC/Kavix | 10 | 9 | Dùng biến màu/font KMC. Trừ: menu trái thu biểu tượng riêng ở /sales (900–1359 px) |
| Hiệu suất, ổn định | 10 | 9 | 1 request/chọn khách, 0 AI, 0 lỗi console. Trừ: chưa có baseline, chưa thử tải lớn |
| **Tổng** | **100** | **92** | Tiêu chí loại (lỗi quyền gửi/duyệt, mất dữ liệu): không phát hiện — test server + E2E |

## 7. Phân quyền Zalo

Theo D41-18 (dev 4e3722b): chỉ CEO xem chat Zalo của mọi nhân viên; trưởng phòng/quản trị/Sales chỉ thấy nick của mình (`Viewer.allZalo = canViewAllZalo`). Trưởng phòng vẫn lọc theo người phụ trách và xem khách CRM của mọi Sales (`isSalesManager`).

## 8. Khách đa kênh Messenger + Zalo (CEO hỏi 17/12)

- Zalo tự đổ về /sales qua cầu nối (không cần nút đồng bộ). Mỗi kênh là 1 hội thoại; hai kênh nối khi cùng `lead_id` (khách CRM).
- Hồ sơ khách Messenger: nếu có cuộc chat Zalo CHƯA gắn khách mà SĐT đã xác nhận trùng SĐT khách → mục "Khách có Zalo chưa gắn" + nút "Gắn cùng khách". Không tự gộp (một số có thể dùng chung).
- Quyền D41-18: chỉ CEO, Quản trị hoặc người giữ nick mở/gắn được; người khác chỉ thấy "Khách có Zalo với nick của X", không thấy nội dung. Server kiểm lại (`setConversationLead` → `assertConvAccess`).
- Cuộc chat Zalo chưa gắn: ô "Tìm khách CRM" (tên, công ty, SĐT ≥4 số; Sales chỉ thấy khách mình) → "Gắn vào".
- Hàng đợi: nhãn kênh "Messenger + Zalo" khi khách đã nối hai kênh. Tìm theo SĐT ra mọi kênh của khách.
- Test: `tests/sales_workspace.test.ts` (2 test mới), E2E 43/43, ảnh `evidence/sales-multichannel-1366x768.jpg`.
- Lỗi còn theo dõi: React #418 (lệch HTML khi hydrate) ngẫu nhiên ~2/10 lượt E2E ở /sales khi tải trang. So HTML máy chủ với DOM sau khi dựng lại: không khác nội dung. Đã bỏ `<noscript>` và hoãn chấm "đang mở" tới sau hydrate, chưa hết. React tự dựng lại phía trình duyệt, không mất thao tác.

## 9. Một cửa sổ cho cùng khách (CEO 17/12 chiều: "chuyển đổi trong khung chat")

- Hàng đợi: khách đã nối nhiều kênh (cùng `lead_id`) chỉ còn **1 dòng** = hội thoại ưu tiên nhất của khách; số trên tab và KPI Quá hạn/Chờ trả lời/Cần Sales nhận đếm theo khách. Đang xem kênh khác của khách thì dòng đó vẫn được đánh dấu.
- Khung chat: thanh `Tất cả kênh | Messenger | Zalo`. "Tất cả kênh" (mặc định) = lịch sử nối tiếp theo thời gian, mỗi tin có nhãn kênh; tab kênh = chỉ kênh đó (`?kv=one`). Khung soạn trả lời qua kênh đang chọn ("Trả lời qua Messenger"); ở tab Zalo (KMC không gửi Zalo) có lối "Trả lời qua Messenger →".
- Nháp/chờ duyệt chỉ hiện cho hội thoại đang chọn; "Tất cả kênh" mở trên hội thoại Messenger nếu có.
- D41-18: Zalo của nick người khác chỉ hiện tab mờ "Zalo · nick X" (không link, không nội dung, không vào lịch sử gộp).
- Sales AI (soạn nháp): thêm tối đa 15 tin gần nhất của kênh khác cùng khách, gắn nhãn [Zalo]/[Messenger], đưa vào phần dữ liệu không tin cậy, dặn "coi là MỘT khách, không hỏi lại". Ước tính thêm vài trăm token/lượt, chỉ khi khách có kênh khác; trần chi phí hiện có giữ nguyên.
- Khung soạn luôn nằm trọn trong màn hình khi khung chat chật (phần duyệt nháp tự co, tự cuộn).
- Test: `tests/sales_multichannel.test.ts` (4 test: 1 dòng/khách, gộp lịch sử, quyền Zalo, ngữ cảnh AI), E2E 48/48, ảnh `evidence/sales-merged-channels-1366x768.jpg`.

## 10. Rollback

Chỉ đổi mã, không migration, không đổi dữ liệu. Rollback = `git revert` các commit "Sales Workspace P0/P1/P2" (hoặc revert PR) rồi deploy lại theo quy trình hiện có. Commit P0 có thể giữ riêng (chặn duyệt ở server) nếu chỉ muốn bỏ giao diện mới.
