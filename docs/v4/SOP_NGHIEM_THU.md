# KMC V4 — Hoàn thiện và nghiệm thu 12 SOP

CEO giao 13/12/2026 10:24. Ngưỡng đạt: **trên 90/100 điểm mỗi SOP**. Giữ nguyên kiến trúc V4 (A01 Claude Max qua Paperclip, A02 = A12 OpenAI, n8n thực thi, Supabase), không thêm AI agent, không phát sinh ngân sách ngoài trần đã duyệt.

## 1. Thang điểm (100 điểm, 10 tiêu chí × 10)

Mỗi tiêu chí chấm 0 / 5 / 10. Điểm "kiểm bằng code" do `scripts/v4-sop-score.ts` chấm tự động, không dùng AI. Điểm "thực thi" chỉ có khi có bằng chứng chạy thật trên production.

| # | Tiêu chí | 10 điểm khi | Cách kiểm |
|---|---|---|---|
| 1 | Điều kiện kích hoạt | Mỗi điều kiện gắn với một nguồn kích hoạt có thật: routine Paperclip, workflow n8n, hoặc sự kiện KMC | Code: đối chiếu `kich_hoat_may` với danh mục routine/workflow |
| 2 | Người chịu trách nhiệm | Có người làm, người kiểm, người duyệt (RACI), đúng 2 AI agent + người | Code |
| 3 | Quyền hạn | Mỗi quyền "được làm ngay" / "phải xin duyệt" ánh xạ tới chặn bằng code (guard, trigger DB, phiếu duyệt) | Code: mọi `quyen_han_may` trỏ tới cơ chế có thật |
| 4 | Công cụ | Mọi công cụ ghi trong SOP có trong danh mục công cụ A01 hoặc n8n | Code: đối chiếu catalog |
| 5 | KPI | Mỗi KPI có công thức và nguồn dữ liệu (bảng/cột) đo được | Code: truy vấn KPI chạy được, trả số hoặc "chưa xác định" |
| 6 | SLA | Mỗi SLA có thời hạn đo được và nơi phát hiện trễ | Code |
| 7 | Đầu ra | Đầu ra có định dạng và nơi lưu | Code |
| 8 | Nghiệm thu | Điều kiện nghiệm thu kiểm được bằng dữ liệu, không cảm tính | A12 chấm |
| 9 | Ngoại lệ, xử lý lỗi, rollback | Có lỗi thường gặp, số lần thử lại, người được báo, cách quay lại | A12 chấm |
| 10 | Thực thi thật | Có ít nhất một lượt chạy thật qua Paperclip: work item đi hết vòng đời tới điểm dừng đúng luật, có bằng chứng | Bằng chứng trong `docs/v4/evidence/sop/` + A12 kiểm |

Nghiệm thu độc lập: A12 đọc SOP, kết quả chấm bằng code và bằng chứng thực thi, trả điểm tiêu chí 8–10 và PASS/REVISE/BLOCK. Chi phí ~500 đ/SOP, chia theo ngày để không vượt trần A12 2.500 đ/ngày.

## 2. Việc cần làm

| Đợt | Việc | Kết quả |
|---|---|---|
| 1 | Sửa 3 lỗi đã thấy ở PoC | (a) Sổ ngân sách quảng cáo: chi thực tế theo ngày/tháng lấy từ `ad_daily`, một nguồn duy nhất cho A01, A02, dashboard. (b) Đồng bộ lead: bỏ đếm trùng `lead` + `onsite_conversion.lead_grouped`; tin nhắn Messenger từ quảng cáo vào CRM. (c) Vòng kiểm soát A02: tối đa 2 lần sửa trước khi lên CEO; thiếu dữ liệu thì giao người có dữ liệu, không dồn CEO |
| 2 | Thang điểm + máy chấm | `scripts/v4-sop-score.ts`, báo cáo điểm từng SOP |
| 3 | Viết lại SOP-03…07 (ưu tiên) | Đủ trường máy đọc được, ánh xạ công cụ/quyền/KPI có thật |
| 4 | Nối A01 với Paperclip + n8n | Routine Paperclip theo lịch cho từng SOP; n8n gọi webhook routine khi có sự kiện; A01 tự cập nhật trạng thái/ghi chú issue Paperclip; lỗi workflow → N00 → issue |
| 5 | A01 chủ động làm | Thêm công cụ thực thi trong quyền (tạm dừng/giảm chi quảng cáo lãng phí, cập nhật lead, giao Sales, soạn nội dung nháp); chỉ dừng ở cổng duyệt bắt buộc |
| 6 | Viết lại SOP-01, 02, 08…12 | Như đợt 3 |
| 7 | Chạy thật 12 SOP | Mỗi SOP một lượt qua Paperclip, bằng chứng, A12 nghiệm thu |
| 8 | Trình CEO | Bảng điểm + bằng chứng; CEO duyệt từng SOP → `active` (D-009) |

## 3. Giới hạn giữ nguyên
- Tăng chi, bật chiến dịch, tạo chiến dịch: vẫn phiếu CEO (guard.ts). Kill switch giữ nguyên.
- Không tự gửi tin nhắn/gọi khách. Deal Hunter chỉ tạo cơ hội và giao Sales.
- Thay đổi lên production: CEO duyệt từng lần đưa vào `dev`.
