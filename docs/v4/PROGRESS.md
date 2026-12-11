# KMC V4.0 — Tiến độ (đọc file này đầu tiên khi tiếp tục)

Cập nhật: 11/12/2026 22:30 (giờ Việt Nam). Branch: `claude/project-thread-5fhpqs`.

## Đang ở đâu
**P0 — Audit và Subscription-First.** Audit + kiểm chứng xong. PoC bị chặn bởi quyền truy cập và quyết định CEO.

## Đã xong
- docs/v4: MASTER_SPEC, ARCHITECTURE, IMPLEMENTATION, ACCEPTANCE, DECISIONS, PROGRESS, P0_AUDIT; CLAUDE.md gốc repo.
- Audit production (chỉ đọc) + chi phí AI thật: 709.410 đ / 703 lượt (06–11/12), 100% Anthropic API trả phí.
- Kiểm chứng 12 câu hỏi subscription với nguồn chính thức → P0_AUDIT §3.

## Đang chờ CEO (blocker)
1. Quyết D-002 (A01 qua Max/Claude Code), D-003 (A02 qua OpenAI API), D-004 (fallback).
2. Quyền VPS Paperclip/n8n: SSH cho phiên làm việc, hoặc CEO tự chạy script cài.
3. CEO tự chạy `claude setup-token` trên VPS (không gửi token qua chat).
4. `OPENAI_API_KEY` nếu duyệt D-003.

## Bước tiếp theo (khi có quyền)
1. Cài Claude Code trên VPS, tạo agent A01 `claude_local` trong Paperclip (giữ 7 vị trí cũ, paused).
2. Vai trò DB chỉ đọc cho A01 (migration + rollback), công cụ KMC chỉ đọc.
3. Chạy PoC: Paperclip → A01 đọc lead/ads → skill → việc n8n an toàn (ghi `automation_runs`) → A02 kiểm → ghi chi phí/evidence vào docs/v4/evidence/.
4. Đo chi phí/nhiệm vụ, chốt P0, commit, sang P1.

## Ghi chú cho phiên sau
- Không đọc lại MASTER_SPEC toàn bộ; dùng bảng phân bổ trong IMPLEMENTATION.md.
- PROGRESS.md gốc repo là tiến độ V3.1 — giữ nguyên.
