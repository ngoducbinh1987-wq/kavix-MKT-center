# Tổng quan điều hành V2 (CEO Executive Dashboard, route `/`, 17/12/2026)

Branch `claude/project-thread-ayi2en`. Đặc tả: "MASTER PROMPT — NÂNG CẤP TỔNG QUAN KMC V2" + bản mẫu `KMC_CEO_Executive_Dashboard_V2.html` (CEO 17/12). Quyết định D41-21.
Không migration, không bảng mới, không agent/model/LLM call mới, không đổi quy tắc duyệt/quyền/ngân sách/định nghĩa KPI. Bằng chứng: `evidence/`.

## 1. Thay đổi
| Giai đoạn | Tệp | Nội dung |
|---|---|---|
| P0 | `src/v3/executive.ts` (mới) | `crmCareCounts`: một câu SQL tổng hợp, **đúng định nghĩa và phạm vi quyền của CRM V2** (`OPEN_STAGES` lấy từ `STAGE_GROUPS`, `crmScope/leadVisibleSql`) → số trên Tổng quan = số trên `/crm/leads`, không tải toàn bộ khách. `unreadNoticeGroups`: thông báo chưa đọc của chính người xem, gom theo loại, không đánh dấu đã đọc. `goalView`: % thật (5/2 = 250%), mục tiêu 0 → "—", chưa đạt xếp trước. `buildActions`: hàng đợi việc cần điều hành theo quy tắc cố định (không AI). |
| P0 | `src/v3/ceo.ts` | Thêm (không đổi câu cũ): `stats` (số gốc dải KPI), `decisions_total` (đếm thật, trước đây chỉ có danh sách tối đa 8), `requested_by_agent`, `summary`/`status` của tín hiệu, `money.tracked` (không có sổ ngân sách → "Chưa xác định", không hiện 0 đ). Sửa nhãn sai "Form kavix.vn + Sales nhập" → "Mọi nguồn" (câu đếm vốn gồm cả Messenger/Zalo). |
| P0 | `src/components/exec/sections.tsx` | % hạn mức vị trí AI hiện **giá trị thật** (thanh cắt ở 100% nhưng nhãn 124%, 212%…). Trước đây `Meter` cắt ở 100% nên trang cũ hiện "100%" cho vị trí đã vượt. Ghi rõ "hạn mức theo dõi, không chặn chi; trần thật là ngân sách tháng". Tỉ lệ "không ra kết quả" khi chưa có chi phí → N/A (trước là 0%). |
| P1 | `src/app/(app)/page.tsx`, `src/components/exec/*` | Bố cục: tiêu đề + "Báo cáo điều hành" → **6 KPI một hàng** (Lead thật, Lead đủ ĐK, Doanh thu, CRM quá hạn, Chờ CEO, Chi phí AI; mỗi ô bấm tới đúng trang/bộ lọc) → dải chỉ số bổ sung → lưới 2×2: **Việc cần điều hành** (tab Ưu tiên / CEO duyệt / Kinh doanh / AI & ngân sách / Thông báo, lọc tại trình duyệt) · **Mục tiêu tuần** · **Tín hiệu cơ hội** (nhãn "Chưa xác minh", ngăn chi tiết có nguồn/hạn/phụ trách) · **Hiệu quả & ngân sách AI** (4 chỉ số + 5 vị trí xếp theo % hạn mức, ngăn đủ 7 vị trí + chi phí đơn vị) → dải hoạt động (việc hôm nay, kế hoạch tiếp theo, giao việc CMO AI, trao đổi, hệ thống, báo cáo trong ngăn/link). |
| P1 | `src/components/exec/client.tsx` | `ExecDrawer` (Escape/× đóng, focus vào ngăn và trả về nút), `DecisionCenter` (tab, `role=tablist`), `SubmitOnce` (khóa nút gửi khi đang gửi — chống giao việc trùng; dùng chung cho `QuickTask`). |
| P1 | `src/app/globals.css` (khối "Tổng quan điều hành V2") | Cùng token/cỡ chữ/nhãn trạng thái với `.sw-*` (Sales) và `.cx-*` (CRM V2). 900–1439 px: menu trái thu thành dải biểu tượng như `/sales`, CRM. Danh sách việc cao bằng khối mục tiêu, tự cuộn, có bóng mờ báo còn dòng. Mobile: KPI 2 cột, khối xếp dọc. |
| P2 | `tests/exec_dashboard.test.ts`, `tests/ui/exec_*.ts` | 11 test đơn vị/Postgres + E2E trình duyệt 26 bước + ảnh/đo bố cục 4 kích thước. |

Giữ nguyên chức năng: phê duyệt (mở `/approvals/<id>`, duyệt vẫn qua trang gốc + guard), mục tiêu, tín hiệu, việc hôm nay, kế hoạch tiếp theo, chi phí + chi phí đơn vị, bảng nhân sự AI đủ cột, giao việc CMO AI (W10, chỉ khi bấm Gửi), báo cáo, tình trạng hệ thống. Không còn khối nào bị mất; phần chi tiết vào ngăn (1 bấm).

## 2. Định nghĩa số liệu (nguồn · phạm vi · kỳ)
| Chỉ số | Nguồn / cách tính | Phạm vi | Kỳ | Thiếu dữ liệu |
|---|---|---|---|---|
| Lead thật | `kmc.leads` tạo trong kỳ, `not is_test`, `stage <> 'opted_out'` | toàn org (như trước) | tháng, giờ VN | 0 là số thật |
| Lead đủ điều kiện | `lead_events.to_stage = 'qualified'` (khách khác nhau) | toàn org | tháng | 0 là số thật. Dòng phụ: số lead `lead_type = 'rfq'` |
| Doanh thu Marketing | Σ `orders.actual_revenue`, `status = 'confirmed'` | toàn org | tháng | **chưa từng có đơn xác nhận → "Chưa xác định"** |
| CRM quá hạn | `next_care_at` trước hôm nay (giờ VN), không tạm dừng, không từ chối; mẫu số = tổng khách trong quyền (không gồm lead thử, hồ sơ gộp) | theo quyền CRM (Sales chỉ khách được giao; vai trò không có `crm.read` → "Không có quyền xem") | hiện tại | — |
| Chờ CEO quyết định | `approvals.status = 'pending' and expires_at > now()` (cùng câu với số trên menu Phê duyệt) | toàn org | đang mở | — |
| Chi phí AI tháng | `budgets` `ai:month` (spent + reserved) / hạn mức CEO duyệt | toàn org | tháng | không có sổ ngân sách → "Chưa xác định"; không có hạn mức → "Chưa có ngân sách được duyệt" |
| Cơ hội mở / chờ trả lời | CRM V2 (`OPEN_STAGES`; khách nhắn sau lần liên hệ cuối) | theo quyền CRM | hiện tại | — |
| DN xác minh / Google / Nội dung | như trang cũ (`companies.verified_at`; GSC clicks; publications production) | toàn org | hiện tại / 30 ngày / tháng | Google không có dữ liệu → N/A |
| Không ra kết quả | (chi lượt lỗi + tự kiểm tra) / tổng chi `llm_calls` | toàn org | 30 ngày | tổng chi = 0 → N/A |
| % trần vị trí (18/12) | `positionCapUsage` (src/v3/value.ts) = đúng số cổng chặn dùng: chi tháng của tác tử thuộc vị trí, KHÔNG tính việc tự đánh giá (đề thi, chấm, benchmark) / `positions.month_cap_vnd` | toàn org | tháng | trần 0 → "Không đặt" |
| AI phát sinh tiền (KPI 6, 18/12) | `llm_calls` provider ≠ anthropic (GPT API, Gemini/API ảnh) / trần `ai:extra:month` | toàn org | tháng (giờ VN) | chưa có trần → "Chưa có trần tháng" |
| Credits Claude trong gói | `llm_calls` provider = anthropic / (`resource_manager.credits.anthropic_api.monthly_credit_usd` × `model_prices.usd_vnd`) | toàn org | tháng dương lịch (chu kỳ credits chưa xác định) | thiếu cấu hình → N/A |

Các nhóm CRM có thể trùng nhau (khách vừa quá hạn vừa chờ trả lời) → không cộng dồn. "Lead thật tháng" ≠ "hồ sơ CRM" (khác kỳ) ≠ "cơ hội mở" (khác trạng thái) — nhãn ghi rõ.

**Đối chiếu dữ liệu thật (chỉ đọc, 17/12 ~15:20 giờ VN, Supabase prod):** câu SQL `crmCareCounts` trả 64 khách, 64 mở, **46 quá hạn**, 19 chờ trả lời (khớp CRM V2 sau deploy: 46 quá hạn); 2 đề xuất chờ; 0 đơn xác nhận → Doanh thu "Chưa xác định". Hạn mức vị trí: **CMO AI 124%, Performance & QA 212%** — trang cũ hiển thị cả hai là "100%".

## 3. Hàng đợi "Việc cần điều hành" (quy tắc cố định, chỉ đọc + điều hướng)
| Quy tắc | Mức | Link |
|---|---|---|
| Đề xuất chờ duyệt (hết hạn < 24 giờ → nghiêm trọng) | nghiêm trọng / chú ý | `/approvals/<id>` |
| CRM quá hạn > 0 | nghiêm trọng | `/crm/leads?quick=late` |
| Khách chờ trả lời > 0 | chú ý | `/crm/leads?quick=waiting` |
| Có lead thật trong tháng nhưng 0 lead đủ điều kiện | chú ý | `/pipeline` |
| Chi AI tháng/ngày ≥ 80% (≥ 100% nghiêm trọng) | chú ý / nghiêm trọng | `/analytics/cost` |
| Ngoài gói: trần tháng `ai:extra:month` ≥ 80% (≥ 100% nghiêm trọng); chưa có trần → thông tin "Cần CEO" | chú ý / nghiêm trọng / thông tin | `/analytics/cost` |
| Ngoài gói: tác tử GPT ≥ 80% trần ngày (≥ 100% nghiêm trọng); hết lượt ảnh/ngày | chú ý / nghiêm trọng / thông tin | `/analytics/cost`, `/creative` |
| Credits Claude ≥ 80% (hết thì AI Claude dừng, không phát sinh tiền); chưa xác nhận tắt tự nạp | chú ý / nghiêm trọng | `/ai-resources` |
| Vị trí ≥ 80% trần vị trí (≥ 100% nghiêm trọng: việc bị chặn) | chú ý / nghiêm trọng | `/team` |
| Không ra kết quả > 20% | chú ý | `/quality` |
| Việc AI thất bại/bị chặn 30 ngày | thông tin | `/tasks` |
| Thông báo chưa đọc (gom theo loại) | thông tin | link của thông báo |
Xếp: mức → nhóm (CEO → kinh doanh → AI → thông báo) → hạn. Tab "Ưu tiên" = nghiêm trọng + chú ý. Không có nút duyệt/gửi/giao việc trực tiếp trên dòng (tránh duyệt nhầm thiếu ngữ cảnh).

## 4. Kiểm thử
- `npm test`: **754 đạt / 4 bỏ qua** (gồm 11 ca mới `tests/exec_dashboard.test.ts`: % > 100% và mục tiêu 0, thứ tự mục tiêu, quy tắc hàng đợi, không quyền CRM, không ngân sách, số CRM = `summarize(loadRows)` của CRM V2 cho CEO và Sales, thông báo không bị đánh dấu đọc, đề xuất đếm thật > 8, doanh thu null, 0 lượt gọi AI). `npm run lint`, `npm run typecheck`, `npm run secrets:scan`, `next build` đạt.
- E2E trình duyệt `tests/ui/exec_dashboard.ts` (bản build, DB kiểm thử `tests/ui/exec_setup.ts`, dữ liệu giả lập): **29/29** (18/12, thêm 3 kiểm tra chi phí ngoài gói) — `evidence/e2e-results.txt`. Gồm: 6 KPI một hàng; KPI CRM = bộ lọc Quá hạn của CRM (CEO 9 = 9; Sales 3 = 3 trong 8 khách được giao); Chờ CEO = menu = DB; tab lọc; ngăn tín hiệu (focus/Escape); ngăn 7 vị trí; mở form giao việc không gửi; 0 POST, 0 gọi AI khi lọc/mở ngăn; vai trò Kỹ thuật thấy "Không có quyền xem"; không cuộn ngang ở 1920/1366/1024/390; trước/sau số việc, lượt gọi AI, thông báo chưa đọc, đề xuất chờ không đổi.
- Hiệu suất: thêm 3 câu SQL tổng hợp (CRM, thông báo, đếm đề xuất), 0 lượt gọi AI, không polling. Tải trang 1366 bản build cục bộ ~0,7–0,8 s.
- Chưa kiểm: dữ liệu production qua giao diện (chưa deploy; chỉ đối chiếu câu SQL ở trên), trình đọc màn hình thật.

### Đo bố cục (`evidence/*-layout-metrics.json`, ảnh `truoc-*`, `sau-*`)
| Viewport | Trước | Sau |
|---|---|---|
| 1366×768 | trang 2.266 px; màn đầu: 5 KPI + "Cần anh quyết" + mục tiêu | trang 1.021 px (−55%); màn đầu: 6 KPI + chỉ số phụ + việc cần điều hành + mục tiêu tuần đủ; tín hiệu/AI bắt đầu ở 603 px |
| 1920×1080 | 2.266 px | 6 KPI + 4 khối + dải hoạt động nằm trọn màn đầu (đáy 989 px) |
| 1024×768 | 2.497 px | 1.132 px, menu biểu tượng, KPI 3 cột, lưới 2 cột |
| 390×844 | 3.813 px | 2.411 px, KPI 2 cột, khối xếp dọc, không cuộn ngang |
Ghi chú có sẵn (không sửa, dùng chung mọi trang): menu trái `height: calc(100vh - 53px)` trong khi thanh trên cao 61 px → mọi trang dư 8–9 px cuộn ở 1080.

## 5. Rubric (tự chấm theo bằng chứng — cần A02/CEO chấm độc lập)
| Hạng mục | Tối đa | Điểm | Căn cứ / trừ |
|---|---|---|---|
| Phân cấp thông tin | 20 | 19 | Kết quả kinh doanh → cảnh báo → mục tiêu ngay màn đầu 1366; FHD thấy toàn bộ. Trừ: ở 1366 tín hiệu/AI phải cuộn ~250 px. |
| Năng lực CEO điều hành | 25 | 23 | Hàng đợi 5 tab, mức độ + phụ trách + hạn + link 1 bấm; vượt hạn mức hiện % thật. Trừ: chưa có hạn/owner cho cảnh báo CRM ngoài "Sales" (dữ liệu chưa có người phụ trách theo nhóm); số đề xuất > 8 chỉ liệt kê 8 dòng. |
| Đầy đủ chức năng/dữ liệu | 20 | 19 | Giữ đủ chức năng cũ, số CRM khớp CRM V2 (test + E2E + prod), unknown ≠ 0, quyền đúng. Trừ: "Doanh thu Marketing" vẫn là mọi đơn xác nhận (chưa lọc theo `attribution_method`) — cần CEO chốt định nghĩa. |
| Trực quan & responsive | 15 | 14 | 4 kích thước không cuộn ngang, không chồng lấn, chữ ≥ 11 px. Trừ: tab việc cần điều hành trên 390 px phải vuốt ngang để thấy "AI & ngân sách/Thông báo". |
| Đồng nhất KMC | 10 | 9 | Cùng token, KPI, nhãn trạng thái, menu thu gọn với Sales/CRM V2. Trừ: dải hoạt động mobile còn vạch ngăn đầu dòng khi xuống hàng. |
| Hiệu suất | 10 | 10 | 0 AI, 0 request thêm khi lọc/mở ngăn, +3 câu SQL tổng hợp, không tải toàn bộ khách. |
| **Tổng** | 100 | **94** | |

## 6. Cần CEO chốt
1. "Doanh thu Marketing" = mọi đơn `confirmed` (như cũ) hay chỉ đơn có `attribution_method` từ Marketing? Hiện chưa có đơn nên đều "Chưa xác định".
2. ~~Hạn mức vị trí~~ — 18/12 đã rõ: trần vị trí CÓ chặn (cổng giá trị V3, `position_caps=true`) nhưng KHÔNG tính tiền tự đánh giá; số 124%/212% hôm 17/12 là do Tổng quan cộng cả tiền thi/chấm → sai. Số đúng 18/12: CMO AI 146.923/400.000 đ (37%), Performance & QA 40.459/200.000 đ (20%). Claude chỉ dùng credits gói Max (đã tắt tự nạp) → không phát sinh tiền; thẻ nâng hạn mức đã rút.

## 6b. Kiểm soát chi phí ngoài gói (18/12/2026, D41-22)
- CEO: các vị trí dùng Claude đã cố định trong gói Max 100 USD → chỉ cần kiểm soát phần có thể phát sinh tiền.
- Sổ tháng 12 (prod, đến 18/12 07:15): Anthropic 1,175 tr đ (≈ 44 USD credits); **ngoài gói: 19.825 đ (A12 GPT A02 kiểm soát)**; A14 0 đ; Gemini ảnh 0 lượt (1.400 đ/ảnh, tối đa 3 lượt/ngày); GPT ảnh tắt.
- Lỗ hổng: không có trần tháng riêng; tổng trần ngày A12 10k + A14 10k + Gemini 4,2k ≈ 750k/tháng. **CEO chọn trần 200.000 đ/tháng** (thẻ 18/12 07:27) → dòng `ai:extra:month` 200.000 đ đã ghi prod (spent đồng bộ 19.825 đ, audit `budget.approve`).
- Cưỡng chế: `extraMonthScopes(provider)` (src/core/ai/budget.ts) thêm `ai:extra:month` làm phạm vi TÙY CHỌN của `reserve_budget_v2` ở mọi đường giữ chỗ (gateway đồng bộ + sửa JSON + kiểm trước Batch, Batch, agent_loop, Creative ảnh) khi provider ≠ anthropic. Không có dòng → không chặn; vượt → `BUDGET_EXCEEDED:ai:extra:month` (fail closed). Anthropic không bị ảnh hưởng. Không migration.
- Test: `tests/uat_cost.test.ts` (OpenAI bị chặn khi vượt, Claude không bị tính, chưa có dòng → không chặn); `tests/exec_dashboard.test.ts` (aiCostView, quy tắc hàng đợi); E2E 29/29.
- Rollback: revert commit; dòng ngân sách `ai:extra:month` có thể giữ (không ai đọc) hoặc đặt `limit_amount` rất lớn.
- Cần CEO xác nhận: tài khoản OpenAI API trả trước và đã tắt tự nạp (không kiểm tra được từ KMC).

## 7. Chạy thử / Rollback
- Dựng DB kiểm thử: `DATABASE_URL=<db kiểm thử> APP_ENV=test npx tsx tests/ui/exec_setup.ts` (XÓA SẠCH DB đó; tài khoản `ceo@test.vn`, `sales@test.vn`, `tech@test.vn`, mật khẩu mặc định của helper kiểm thử). `next build && next start`, rồi `BASE_URL=… EXEC_PW=… DATABASE_URL=… npx tsx tests/ui/exec_dashboard.ts` và `tests/ui/exec_shots.ts`.
- Rollback: không có migration/dữ liệu. Revert commit `Tổng quan V2 …` (hoặc revert merge PR) → trang Tổng quan V3 cũ trở lại. Không ảnh hưởng `/sales`, `/crm/leads`, `/approvals`, `/goals`.
