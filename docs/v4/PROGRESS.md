# KMC V4.0 — Tiến độ (đọc file này đầu tiên khi tiếp tục)

Cập nhật: 13/12/2026 09:25 (giờ Việt Nam). Branch: `claude/project-thread-5fhpqs`, đã gộp vào `dev` (commit 60bb3ff).

## Đang ở đâu
P0 xong phần audit/kiểm chứng; PoC chờ VPS. P1 và P2 đã làm phần code không cần quyền truy cập; kiểm thử 373/373 đạt (11 test V4 mới).

## Đã xong
- P0: docs v4, audit production (chỉ đọc), kiểm chứng subscription (P0_AUDIT.md). CEO duyệt D-002 (A01 = Max qua Claude Code), D-003 (A02 = OpenAI API).
- P2: migration 0041 (+ rollback): `work_items` 12 trạng thái + cổng kiểm soát bằng trigger, `work_item_log`, `sops`, `skills_registry`, `audit_findings` (chỉ thêm), chế độ sổ `subscription`.
- P2: 12 SOP (`src/v4/sops.ts`, nháp chờ CEO), 12 Skill (`src/v4/skills.ts`, xuất `deploy/v4/a01/.claude/skills`), `seedV4`.
- P1: A02 = A12 (`src/v4/a02.ts`): đọc dữ liệu gốc, PASS/REVISE/BLOCK, tối đa 1 vòng sửa, không khả dụng → CEO.
- P1: cổng công cụ A01 `/api/v4/a01/tools`, `/tools/[name]`, `/finish` (`src/v4/a01_api.ts`) + MCP proxy `deploy/v4/kmc-mcp.mjs`.
- P1: script cài VPS `deploy/v4/install-a01.sh` + hướng dẫn `docs/v4/HUONG_DAN_VPS.md`.

## Production (13/12/2026, CEO duyệt 09:09)
- Supabase: 0041 đã áp (đối chiếu md5 hàm/ràng buộc/cột/trigger/policy khớp bản test), 12 SOP nháp, 12 Skill, A12 config, trần `ai:agent:A12:day` 2.500 đ, audit_logs `v4.deploy`.
- Vercel: dev → production, trạng thái Vercel success; `/api/v4/a01/tools` trả 401 (cần token); V3 Tổng quan chạy bình thường.
- VPS: OVH `vps-c345ac5f.vps.ovh.ca` (Paperclip :8443, n8n :9443).

## Sự cố A04 làm treo AI (15/12/2026) — branch `claude/project-thread-hwrlao`
- Nguyên nhân: "Sửa bài theo QA" vòng 2 (bài chuyên gia) cần >26.000 token đầu ra. Bản Batch bị cắt cụt ở 26.000 → gateway gọi đồng bộ cùng trần, chờ 150 s → tự hủy ("This operation was aborted") → khoản giữ chỗ 7.858 đ thành "chưa rõ" → mọi AI trả phí bị chặn. CEO đối soát lúc 16:48 → việc tự chạy lại → lặp lỗi y hệt (khoản thứ hai, 16:48, vẫn chưa đối soát). Không phải giới hạn hàm Vercel.
- Đã sửa (D-011): chặn trước lượt đồng bộ quá dài (không giữ chỗ, không tốn tiền), xếp lại Batch khi bị cắt cụt, mã `PROVIDER_TIMEOUT`/`OUTPUT_TOO_LONG_SYNC` không tự chạy lại. Kiểm thử: tests/reliability.test.ts (3 ca mới), uat_workflows W03 chạy qua Batch.
- Chưa lên production, A04 vẫn tắt — chờ CEO.

## Đang chờ
2. CEO chạy Bước 3–5 trên VPS/Paperclip (script, setup-token, tạo agent).
3. OPENAI_API_KEY: CEO báo đã cấp 13/12 (chưa kiểm được cho tới khi bản V4 chạy).
4. D-004 (fallback hết quota Max), D-009 (duyệt 12 SOP).

## Bước tiếp theo
- Khi có quyền: PoC đầy đủ, bằng chứng vào docs/v4/evidence/, đóng P0.
- Không cần quyền: P3 (chuẩn hóa n8n theo §XI, Deal Hunter 6 tầng, lịch 24/7), P4 (Dashboard 6 nhóm, Cost Center có dòng subscription).
