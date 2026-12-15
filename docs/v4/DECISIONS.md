# KMC V4.0 — Nhật ký quyết định

Định dạng: mã · ngày · quyết định · lý do · người duyệt · trạng thái.

| Mã | Ngày | Quyết định | Lý do | Duyệt | Trạng thái |
|---|---|---|---|---|---|
| D-001 | 11/12/2026 | Branch V4.0 = `claude/project-thread-5fhpqs` (tách khỏi `dev`). Không merge `dev`, không deploy production khi chưa duyệt | Spec §XXI; quy định branch phiên làm việc | Thực hiện kỹ thuật | Áp dụng |
| D-002 | 11/12/2026 | A01 chạy bằng Claude Code CLI nguyên gốc trên VPS, đăng nhập Max do CEO tự làm (`claude setup-token`), Paperclip `claude_local`. KMC không giữ token subscription | Đường hợp lệ duy nhất để dùng Max tự động (P0_AUDIT §3). Rủi ro điều khoản "ordinary, individual usage" | CEO (thẻ quyết định 11/12/2026 22:09) | Đã duyệt |
| D-003 | 11/12/2026 | A02 dùng OpenAI API trả phí, kiểm toán theo rủi ro, ước tính 18.550–74.200 đ/tháng; không chạy Codex tự động bằng ChatGPT Plus | Điều khoản OpenAI cấm lấy Output tự động; OpenAI khuyên API key cho chạy tự động | CEO (thẻ quyết định 11/12/2026 22:09) | Đã duyệt |
| D-004 | 11/12/2026 | Fallback A01 khi hết quota Max: hoãn việc không gấp; việc gấp dùng API trong trần hiện có (`ai:month` 2.000.000 đ, Opus 300.000 đ) — chỉ khi CEO giữ trần này cho V4 | Spec §XII P3–P4 | Chờ CEO | Đề xuất |
| D-005 | 11/12/2026 | P0 không thay đổi production: không tắt A01 V3.2, không chạm quảng cáo | Spec §XXI; CEO vừa duyệt bật A01 V3.2 lúc 20:48 | — | Áp dụng |
| D-006 | 13/12/2026 | Kiểm soát viên A02 của đặc tả dùng mã nội bộ **A12** trong DB (actor `agent:A12`) | Không lẫn với lịch sử Agent A02 cũ (Market Intelligence) và trần `ai:agent:A02:day` cũ | Kỹ thuật | Áp dụng |
| D-007 | 13/12/2026 | A01 không có mật khẩu DB. Mọi đọc/ghi qua cổng `/api/v4/a01/*` (mã `V4_A01_TOKEN`) dùng lại bộ công cụ có kiểm soát V3.2 + công cụ nhiệm vụ V4. Claude Code của A01 bị chặn Bash/Edit/Write | Least privilege (§XX); một nơi kiểm soát | Kỹ thuật | Áp dụng |
| D-008 | 13/12/2026 | Trần A02: 2.500 đ/ngày (`ai:agent:A12:day`, tối đa ~77.500 đ/tháng) | Suy từ ước tính CEO đã duyệt ở D-003 | Theo D-003; CEO duyệt đưa lên production 13/12/2026 09:09 | Đã áp 13/12/2026 |
| D-009 | 13/12/2026 | 12 SOP nạp ở trạng thái nháp; SOP quan trọng chỉ active khi CEO duyệt (DB chặn) | §IX "Thay đổi SOP quan trọng phải được CEO phê duyệt" | Chờ CEO | Đề xuất |
| D-010 | 13/12/2026 | Đưa V4 lên production: áp 0041, nạp SOP nháp/Skill/A12, trần A12, gộp branch vào `dev` (Vercel) | V3 giữ nguyên, có rollback `db/rollback/0041_down.sql` | CEO (thẻ quyết định 13/12/2026 09:09) | Đã làm 13/12/2026 |
| D-011 | 15/12/2026 | Trần A02 (`ai:agent:A12:day`) nâng lên 10.000 đ/ngày cho tất cả các ngày từ 16/12/2026 (tối đa ~310.000 đ/tháng; chi thực theo số lượt chấm, ~500–1.100 đ/lượt) | Chấm lại đủ 12 SOP cần ~9.000 đ/lượt; trần 2.500 đ chỉ đủ ~3 SOP | CEO (tin nhắn 15/12/2026 21:25), thay D-008 | Đã áp 15/12/2026 |
| D-012 | 15/12/2026 | Tạm tắt agent V3 A04 (Content & SEO) đến khi sửa lỗi mất kết nối làm treo AI trả phí | Việc "Sửa bài theo QA" treo 2 lần ngày 15/12 (BUDGET_COST_UNKNOWN chặn mọi AI) | CEO (thẻ quyết định 15/12/2026 21:19) | Đã tắt 15/12/2026 21:20 |
