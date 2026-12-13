# KMC V4.0 — Kế hoạch triển khai theo giai đoạn

Mỗi mục spec (§) được giao đúng một giai đoạn chính. Mỗi giai đoạn: checklist, tiêu chuẩn nghiệm thu, kết quả kiểm thử, commit riêng (`V4 P<n>: ...`). Branch: `claude/project-thread-5fhpqs` (branch V4.0).

## Bảng phân bổ đặc tả

| § | Nội dung | Giai đoạn |
|---|---|---|
| I, II | Vai trò, mục tiêu | Tất cả (nguyên tắc) |
| III | Hệ thống hiện tại | P0 |
| IV | Kiến trúc chốt | P0 (ghi), P1 (làm) |
| V | Kiểm chứng subscription + PoC | P0 |
| VI | A01, A02 | P1 |
| VII | Agent cũ → Skills | P2 (danh mục, nội dung); P1 (tắt gọi agent cũ) |
| VIII | Vòng đời, state machine, trường nhiệm vụ | P2 |
| IX | 12 SOP | P2 |
| X | Paperclip | P1 |
| XI | n8n | P3 |
| XII | AI Gateway subscription-first | P1 |
| XIII | Unified Business Memory | P4 (cấu trúc P3 dùng trước cho Deal Hunter) |
| XIV | 3 lớp kiểm soát | P2 (L1, L3), P1 (A02 = L2) |
| XV | Tự chủ 24/7, lịch | P3 |
| XVI | Chiến lược F120, phễu, KPI | P3 |
| XVII | Deal Hunter | P3 |
| XVIII | Tối ưu chi phí | P1 (gateway), P4 (đo, Cost Center) |
| XIX | CEO Dashboard 6 nhóm | P4 |
| XX | Bảo mật | P1 (quyền A01/A02), P5 (kiểm thử) |
| XXI | Bảo toàn, audit, KEEP/REMOVE, backup, rollback | P0 (audit), mọi giai đoạn (rollback) |
| XXII | Benchmark A01/A02 | P5 |
| XXIII | Nghiệm thu | P5 |
| XXIV | Lộ trình, shadow, production | P5 |
| XXV | Đóng băng 90 ngày | Sau P5 |
| XXVI | Báo cáo bàn giao | P5 |
| XXVII | Cách làm | Tất cả |

## P0 — Audit và Subscription-First
- [x] Lưu MASTER_SPEC, tạo bộ docs v4, CLAUDE.md
- [x] Audit code, DB production (chỉ đọc), Paperclip, n8n, gateway, skills, chi phí, chiến dịch đang chạy
- [x] Kiểm chứng 12 câu hỏi subscription từ nguồn chính thức (P0_AUDIT §3)
- [x] Danh sách KEEP/REUSE/REFACTOR/DISABLE/REMOVE (P0_AUDIT §5)
- [ ] PoC end-to-end thật (chặn: quyền VPS, `claude setup-token`, phương án A02)
- [ ] Đo chi phí thật/nhiệm vụ trên subscription
Nghiệm thu P0: PoC chạy thật với bằng chứng (run ID Paperclip, dòng `llm_calls`/`automation_runs`, kết quả A02) HOẶC CEO đã quyết phương án thay thế.

## P1 — Kiến trúc, Claude, GPT, Paperclip
- [x] A01 không giữ quyền DB: cổng công cụ `/api/v4/a01/*` + MCP proxy `deploy/v4/kmc-mcp.mjs` (D-007)
- [x] API công cụ KMC cho A01 (tái dùng `src/v32/tools.ts`), mã riêng, kill switch, trần 60 lượt/lượt chạy, nhật ký
- [x] Script cài A01 trên VPS + hướng dẫn (`deploy/v4/install-a01.sh`, `docs/v4/HUONG_DAN_VPS.md`)
- [x] A02 (A12) kiểm soát độc lập qua OpenAI API, PASS/REVISE/BLOCK, không khả dụng → CEO (`src/v4/a02.ts`)
- [ ] Paperclip: agent A01 `claude_local`, agent A02; 7 vị trí cũ → paused (giữ cấu hình)
- [ ] Gateway: tầng subscription/API/hoãn, quota "chưa xác định", circuit breaker, không tự sang API trả phí
- [ ] Tắt gọi agent cũ thường ngày; tắt W26 thi tuyển trên production
- [ ] Một bộ điều phối duy nhất (Paperclip), KMC chỉ thực thi
Nghiệm thu: A01 chạy 1 nhiệm vụ thật qua Paperclip; 0 lượt gọi agent cũ trong 24 giờ; test đạt.

## P2 — SOP, Skills, Governance
- [x] 12 SOP (đủ 18 mục) dạng dữ liệu (`kmc.sops`, `src/v4/sops.ts`) — nháp, chờ CEO duyệt
- [x] 12 Skill đủ 8 mục, nạp theo SOP (tối đa 3), xuất SKILL.md cho Claude Code
- [x] State machine 12 trạng thái, bảng chuyển hợp lệ cưỡng chế bằng DB trigger
- [x] Cổng ở DB: rủi ro cao cần A02 PASS, BLOCK cần CEO, việc cần CEO phải có CEO duyệt, COMPLETED cần bằng chứng, chống trùng, A01 không hạ rủi ro/nâng ngân sách
- [x] A01 không sửa SOP/Skill/kết quả kiểm toán (kiểm thử)
Nghiệm thu: chuyển trạng thái trái quy định bị chặn 100% trong test; nhiệm vụ rủi ro cao không thực thi khi chưa PASS.

## P3 — n8n, Marketing, CRM, Deal Hunter
- [ ] Chuẩn hóa workflow N00–N07 + mới (đồng bộ ads, lead, nhắc Sales, báo giá) theo 11 yêu cầu §XI
- [ ] Deal Hunter: 6 tầng Signal→Opportunity, 10 trường bắt buộc, nguồn hợp lệ
- [ ] Phễu Awareness→Revenue, KPI chính
- [ ] Lịch 24/7 theo §XV, bỏ lượt AI khi không có dữ liệu mới
Nghiệm thu: 3 ngày chạy không CEO, evidence mỗi lượt; 0 tin nhắn tự gửi khách.

## P4 — Dashboard, Cost, Business Memory
- [ ] Dashboard 6 nhóm, số thật, "chưa xác định" khi thiếu nguồn
- [ ] AI Cost Center: subscription, API, theo nhiệm vụ, retry, dự báo, tỷ lệ việc bằng code
- [ ] Business Memory 13 nhóm, mỗi mục có nguồn/thời điểm/xác minh/quyền
Nghiệm thu: CEO kiểm 10 số ngẫu nhiên khớp DB.

## P5 — Testing, Acceptance, Production
- [ ] Benchmark ≥ 50 tình huống: V3.1 vs Claude trực tiếp vs V4.0 (ngoài production, ngân sách CEO duyệt)
- [ ] A02 với lỗi cài sẵn (7 loại)
- [ ] 16 kịch bản sự cố §XXIII
- [ ] Shadow mode, một phiên bản thực thi
- [ ] CEO duyệt production → theo dõi 14 ngày → báo cáo bàn giao 21 mục
