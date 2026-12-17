# CRM Management One-Screen V2 (`/crm/leads`, 17/12/2026)

Branch `claude/project-thread-042tpv`. Đặc tả: "MASTER PROMPT — HIỆU CHỈNH UI/UX CRM KMC V2" + bản mẫu `KMC_CRM_Management_OneScreen_V2.html` (CEO 17/12). Quyết định D41-19.
Không migration, không bảng mới, không gọi AI, không đổi quy tắc chấm điểm/chăm sóc/quyền. Bằng chứng: `docs/crm/evidence-v2/`.

## 1. Thay đổi
| Giai đoạn | Tệp | Nội dung |
|---|---|---|
| P0 | `src/crm/screen.ts` | `stageDetail`, `handoverOf`: `assigned` là **bàn giao**, không phải giai đoạn → cột Giai đoạn hiện nhóm "Mới", cột Sales hiện "Đã giao Sales / Đang phụ trách / Chưa giao". `summarize` trả `total`, `won`, `ordersMonth`, `quick` (đếm toàn phạm vi). Sắp xếp theo giai đoạn. `orders_month` từ đơn `confirmed`. |
| P0 | `src/crm/customers.ts` | Lịch sử: `eventTitle` (Tạo hồ sơ khách, Đã phân công Sales, Nhắc chăm sóc quá hạn, Giai đoạn → …), `humanizeNote` (mã UUID → tên nhân viên/khách), `actorVi` (system:routing → Hệ thống phân công…), trạng thái báo giá/đơn/việc tiếng Việt. Dữ liệu gốc `lead_events` giữ nguyên. |
| P1 | `src/app/(app)/crm/leads/page.tsx` | 5 KPI bấm-để-lọc; giai đoạn 6 nhóm + hạng A/B/C + điểm TB + giá trị mở; bảng hiệu quả theo Sales (tên/chờ trả lời/quá hạn bấm để lọc); lọc nhanh 1 hàng; hàng lọc chính (tìm · Sales · giai đoạn · hạng · "+ Bộ lọc" · sắp xếp); chip bộ lọc đang bật; bảng 9 cột cố định tiêu đề, cột tên cố định khi cuộn ngang; mật độ Gọn/Thoáng; phân trang + số dòng/trang. |
| P1 | `drawer.tsx`, `enhance.tsx` | Ngăn chi tiết: Escape đóng, focus vào ngăn khi mở và trả về đúng dòng khi đóng (bảng giữ vị trí cuộn); Hồ sơ 360° đưa Việc tiếp theo + liên hệ + nhu cầu lên trên, thẻ điểm xuống dưới; tách giai đoạn và người xử lý; nút "Nhắn ở Bán hàng" → `/sales?c=<hội thoại>` (Zalo nick khác chỉ CEO, D41-18). Tự lọc khi đổi ô chọn, điều hướng mềm, URL gọn. |
| P1 | `src/app/globals.css` (khối CRM) | Desktop ≥1200×640: trang là cột flex cao đúng viewport (cùng cách Sales Workspace), bảng cuộn trong vùng. 900–1199 px: menu trái thu thành biểu tượng như `/sales`. Mobile: thẻ khách gọn, KPI cuộn ngang. |

Giữ nguyên: deep link `?open=<id>&tab=profile|history|care|opp`, xuất CSV theo bộ lọc + phạm vi, thêm khách, sửa hồ sơ, chăm sóc, chuyển Zalo, giao Sales, chuyển giai đoạn, "Phân tích lại bằng AI" (chỉ khi bấm, trong trần CEO), trang đầy đủ `/crm/leads/[id]`.

## 2. Đo bố cục (Playwright, `next build` + `next start`, 64 khách thử ẩn danh, CEO)
| Viewport | Trước | Sau |
|---|---|---|
| 1366×768 | 1 dòng khách đủ ở màn đầu; bảng 1.133 px / vùng 1.096 px (tràn 37 px); dòng 81–100 px; tiêu đề cột 51 px; trang cuộn 2.048 px | **6 dòng đủ**; bảng 1.112 = vùng 1.112 (không tràn); dòng 47 px; tiêu đề 28 px; **trang không cuộn** |
| 1920×1080 | 6 dòng; trang cuộn 1.521 px | **13 dòng**; trang không cuộn |
| 1024×768 | bảng tràn 379 px, cuộn cả trang | menu biểu tượng, bảng cuộn riêng (126 px) với cột tên cố định; không cuộn ngang trang |
| 390×844 | thẻ khách | thẻ khách, KPI cuộn ngang, hộp "Bộ lọc" trong màn hình; không cuộn ngang trang |

Số liệu: `evidence-v2/layout-metrics.json`; ảnh `truoc-*`, `sau-*`.

## 3. Định nghĩa số liệu (đối chiếu Sales Workspace)
| Chỉ số | Định nghĩa | Phạm vi |
|---|---|---|
| Cơ hội đang mở | khách ở nhóm Mới/Tư vấn/Báo giá/Đàm phán (`new, assigned, qualifying, qualified, rfq, quoted, sample, negotiating`) | toàn bộ khách trong quyền, không theo bộ lọc |
| Quá hạn chăm sóc | `next_care_at` trước đầu ngày hôm nay (giờ VN), không tạm dừng, không từ chối liên hệ. Tỷ lệ = quá hạn / tổng khách trong quyền | như trên |
| Chờ trả lời | `last_customer_reply_at` > `last_contact_at`, cơ hội mở | như trên |
| Chờ Zalo | có SĐT, chưa kết nối Zalo, chưa từ chối/không liên lạc được, cơ hội mở | như trên |
| Doanh số tháng | tổng `actual_revenue` đơn `confirmed` trong tháng (giờ VN); **chưa có đơn → "Chưa xác định"** (như `/sales`) | như trên |

Các nhóm có thể trùng nhau (khách vừa quá hạn vừa chờ trả lời), không cộng dồn. Lọc nhanh/KPI hiện số toàn phạm vi; dòng chân bảng ghi "đang lọc trong N".
**CRM 61 "Mới" vs Sales 59 "Đang tư vấn":** khác thực thể, không phải lỗi. CRM đếm khách (`leads.stage`), Sales đếm hội thoại (`sales_conversations.stage = 'consulting'`, `src/v41/dashboard.ts`). Một khách có thể có nhiều hội thoại; hội thoại "đang tư vấn" có thể gắn khách CRM còn ở "Đã giao Sales" vì Sales chưa chuyển giai đoạn khách. Không ép hai số bằng nhau.

## 4. Kiểm thử
- `npm test`: 725 đạt / 4 bỏ qua (gồm `tests/crm_v2.test.ts` 5 ca mới). `npm run lint`, `npm run typecheck`, `npm run secrets:scan` đạt. `next build` đạt.
- E2E trình duyệt `tests/ui/crm_v2.ts` (`CRM_CEO_PW=… CRM_SALES_PW=… npx tsx tests/ui/crm_v2.ts`) (bản build, DB cục bộ, không gửi tin, không tạo bản ghi): **31/31** — `evidence-v2/e2e-results.txt`. Gồm: KPI quá hạn = nút lọc = số dòng = số dòng CSV; tự lọc khi đổi ô chọn giữ lọc cũ; tìm không dấu; sắp xếp + trang 2; mở đúng khách 1 lần bấm, focus, Escape, giữ vị trí cuộn, trả focus; lịch sử không lộ mã; Back trình duyệt; deep link tab; hộp lọc nâng cao trong màn hình (desktop + 390); Sales chỉ thấy khách mình, không có cột/ô Sales, mở hồ sơ người khác bị chặn, CSV chỉ khách mình; 0 lỗi JS; 0 lời gọi dịch vụ AI.
- Chưa kiểm: dữ liệu production thật (chưa deploy), trình đọc màn hình thật, trang khi băng kill switch bật (bố cục flex đã tính, chưa chụp).

## 5. Rubric (tự chấm theo bằng chứng — cần A02/CEO chấm độc lập)
| Hạng mục | Tối đa | Điểm | Căn cứ / trừ |
|---|---|---|---|
| Tổ chức thông tin & bố cục | 20 | 19 | KPI + giai đoạn + Sales + bảng trên một màn 1366×768. Trừ: bảng Sales chỉ thấy 2 dòng không cuộn ở 1366. |
| Năng lực quản trị & đầy đủ dữ liệu | 25 | 23 | 9 cột, giữ mọi chức năng, số theo phạm vi có ghi nhãn, unknown ≠ 0, giai đoạn tách bàn giao. Trừ: việc chăm sóc bị rút gọn (xem qua tooltip/ngăn). |
| Hiệu quả tìm/lọc/xem hồ sơ | 20 | 19 | Lọc nhanh, tự lọc, chip bỏ từng lọc, 1 bấm mở hồ sơ, Escape/focus/giữ cuộn. Trừ: tìm kiếm vẫn cần Enter. |
| Mật độ & responsive | 15 | 13 | 6 dòng (1366), 13 dòng (FHD), không tràn. Trừ: 1024 cuộn ngang trong bảng; mobile danh sách bắt đầu sau phần tổng quan. |
| Nhất quán & dễ đọc | 10 | 9 | Nhãn tiếng Việt, token màu, nhãn chữ kèm màu. Trừ: "Thua / ngừng" bị cắt ở 1366. |
| Hiệu suất & ổn định | 10 | 9 | 0 AI, lịch sử chỉ tải khi mở tab, không thêm request. Trừ: vẫn tải tối đa 3.000 khách rồi lọc ở server (như cũ). |
| **Tổng** | 100 | **92** | |

## 6. Rollback
Không có migration/dữ liệu. Revert các commit `CRM V2 P0/P1/P2` (hoặc revert merge PR) → giao diện 15/12 trở lại. Không ảnh hưởng `/sales`, `/pipeline`, `/crm/care`.
