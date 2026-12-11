# KMC V4.0 — Nhật ký quyết định

Định dạng: mã · ngày · quyết định · lý do · người duyệt · trạng thái.

| Mã | Ngày | Quyết định | Lý do | Duyệt | Trạng thái |
|---|---|---|---|---|---|
| D-001 | 11/12/2026 | Branch V4.0 = `claude/project-thread-5fhpqs` (tách khỏi `dev`). Không merge `dev`, không deploy production khi chưa duyệt | Spec §XXI; quy định branch phiên làm việc | Thực hiện kỹ thuật | Áp dụng |
| D-002 | 11/12/2026 | A01 chạy bằng Claude Code CLI nguyên gốc trên VPS, đăng nhập Max do CEO tự làm (`claude setup-token`), Paperclip `claude_local`. KMC không giữ token subscription | Đường hợp lệ duy nhất để dùng Max tự động (P0_AUDIT §3). Rủi ro điều khoản "ordinary, individual usage" | CEO (thẻ quyết định 11/12/2026 22:09) | Đã duyệt |
| D-003 | 11/12/2026 | A02 dùng OpenAI API trả phí, kiểm toán theo rủi ro, ước tính 18.550–74.200 đ/tháng; không chạy Codex tự động bằng ChatGPT Plus | Điều khoản OpenAI cấm lấy Output tự động; OpenAI khuyên API key cho chạy tự động | CEO (thẻ quyết định 11/12/2026 22:09) | Đã duyệt |
| D-004 | 11/12/2026 | Fallback A01 khi hết quota Max: hoãn việc không gấp; việc gấp dùng API trong trần hiện có (`ai:month` 2.000.000 đ, Opus 300.000 đ) — chỉ khi CEO giữ trần này cho V4 | Spec §XII P3–P4 | Chờ CEO | Đề xuất |
| D-005 | 11/12/2026 | P0 không thay đổi production: không tắt A01 V3.2, không chạm quảng cáo | Spec §XXI; CEO vừa duyệt bật A01 V3.2 lúc 20:48 | — | Áp dụng |
