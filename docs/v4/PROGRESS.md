# KMC V4.0 — Tiến độ (đọc file này đầu tiên khi tiếp tục)

Cập nhật: 13/12/2026 09:20 (giờ Việt Nam). Branch: `claude/project-thread-5fhpqs`. Chưa có gì lên production.

## Đang ở đâu
P0 xong phần audit/kiểm chứng; PoC chờ VPS. P1 và P2 đã làm phần code không cần quyền truy cập; kiểm thử 373/373 đạt (11 test V4 mới).

## Đã xong
- P0: docs v4, audit production (chỉ đọc), kiểm chứng subscription (P0_AUDIT.md). CEO duyệt D-002 (A01 = Max qua Claude Code), D-003 (A02 = OpenAI API).
- P2: migration 0041 (+ rollback): `work_items` 12 trạng thái + cổng kiểm soát bằng trigger, `work_item_log`, `sops`, `skills_registry`, `audit_findings` (chỉ thêm), chế độ sổ `subscription`.
- P2: 12 SOP (`src/v4/sops.ts`, nháp chờ CEO), 12 Skill (`src/v4/skills.ts`, xuất `deploy/v4/a01/.claude/skills`), `seedV4`.
- P1: A02 = A12 (`src/v4/a02.ts`): đọc dữ liệu gốc, PASS/REVISE/BLOCK, tối đa 1 vòng sửa, không khả dụng → CEO.
- P1: cổng công cụ A01 `/api/v4/a01/tools`, `/tools/[name]`, `/finish` (`src/v4/a01_api.ts`) + MCP proxy `deploy/v4/kmc-mcp.mjs`.
- P1: script cài VPS `deploy/v4/install-a01.sh` + hướng dẫn `docs/v4/HUONG_DAN_VPS.md`.

## Đang chờ
1. CEO duyệt: áp migration 0041 + seed + trần A02 lên production, triển khai bản V4 lên Vercel (Bước 1–2 hướng dẫn).
2. CEO chạy Bước 3–5 trên VPS/Paperclip (script, setup-token, tạo agent).
3. OPENAI_API_KEY: CEO báo đã cấp 13/12 (chưa kiểm được cho tới khi bản V4 chạy).
4. D-004 (fallback hết quota Max), D-009 (duyệt 12 SOP).

## Bước tiếp theo
- Khi có quyền: PoC đầy đủ, bằng chứng vào docs/v4/evidence/, đóng P0.
- Không cần quyền: P3 (chuẩn hóa n8n theo §XI, Deal Hunter 6 tầng, lịch 24/7), P4 (Dashboard 6 nhóm, Cost Center có dòng subscription).
