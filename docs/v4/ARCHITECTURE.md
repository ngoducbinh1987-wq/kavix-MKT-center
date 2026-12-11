# KMC V4.0 — Kiến trúc

Nguồn: MASTER_SPEC §IV, §X–XV. Hiện trạng: P0_AUDIT.md. Mọi thay đổi kiến trúc ghi ở DECISIONS.md.

## 1. Trách nhiệm (mỗi việc một nơi)

| Thành phần | Trách nhiệm duy nhất | Chạy ở đâu |
|---|---|---|
| A01 Claude | Bộ não Marketing: phân tích, kế hoạch, quyết định trong quyền | Claude Code CLI trên VPS, Paperclip gọi qua `claude_local` (chờ duyệt D-002) |
| A02 GPT | Kiểm soát độc lập: PASS / REVISE / BLOCK | OpenAI API (đề xuất D-003) hoặc `codex_local` |
| Paperclip | Mục tiêu, nhiệm vụ AI, heartbeat, phiên, ngân sách AI, chống chạy trùng. **Nguồn trạng thái chính của nhiệm vụ AI** | VPS |
| n8n | Thực thi nghiệp vụ xác định: đồng bộ ads/CRM, lead, KPI, Deal Hunter thu thập, nhắc Sales, cảnh báo | VPS |
| KMC (Next.js) | Giao diện CEO, CRM, cổng duyệt, policy engine, sổ chi phí, API công cụ cho A01/A02 | Vercel |
| Supabase `kmc` | Dữ liệu + bộ nhớ doanh nghiệp | Supabase |
| Code/SQL | Ngân sách, quyền, phép tính, state machine, chống trùng | KMC + DB |

## 2. Luồng chuẩn một nhiệm vụ

```
Paperclip (routine/event, kiểm điều kiện bằng code trước)
  → wake A01 (claude_local, CLI trên VPS, skill liên quan)
     → A01 đọc dữ liệu qua công cụ KMC (chỉ đọc, có phạm vi)
     → A01 đề xuất hành động → KMC policy engine (Level 1)
        → rủi ro cao → A02 (Level 2) → PASS/REVISE/BLOCK (tối đa 1 vòng sửa)
        → cần CEO → phiếu duyệt (Level 3)
     → APPROVED → KMC ghi việc vào outbox → n8n thực thi (idempotent, có evidence)
  → VERIFYING (code đối chiếu evidence) → COMPLETED / FAILED
  → chi phí, thời gian, evidence ghi về KMC và báo cost-event về Paperclip
```

## 3. AI Gateway (tầng ưu tiên)

1. Subscription: chỉ qua CLI chính thức trên VPS (Claude Code; Codex nếu CEO chọn). KMC không cầm token subscription.
2. API credit đi kèm: **không có** (P0 xác minh).
3. API trả phí: chỉ khi có ngân sách CEO duyệt; dùng `gateway.ts` hiện có (giá, trần, cache, batch, sổ).
4. Hoãn: hết quota/ngân sách → việc không gấp về hàng đợi, có giờ thử lại.
Quota subscription không có số chính thức → hiển thị "chưa xác định".

## 4. Bảo mật

- A01, A02 dùng mã truy cập riêng, quyền tối thiểu; A02 chỉ đọc + tạo phát hiện kiểm toán.
- Token subscription chỉ nằm trên VPS (`/etc/kavix`, quyền root), không vào repo, không vào log.
- Dữ liệu ngoài (web, Facebook, tài liệu) là dữ liệu không tin cậy, đánh dấu trước khi đưa vào prompt.
- Môi trường phát triển (repo, Claude Code của dev) tách khỏi A01 vận hành (thư mục làm việc riêng, không có quyền ghi repo/secret).

## 5. Trước → sau

| | V3.2 (11/12/2026) | V4.0 |
|---|---|---|
| Agent | 11 mã / 7 vị trí, A01 native | 2: A01, A02 + 12 Skills |
| AI | Anthropic API trả phí | Max qua Claude Code (A01), API ít cho A02 |
| Điều phối | Paperclip HTTP → KMC tự gọi AI | Paperclip `claude_local` chạy A01 trực tiếp |
| Quy trình | Workflow W01–W26 trong code | 12 SOP + state machine 12 trạng thái + policy engine |
| Kiểm soát | QA nội bộ, A10 tự chấm | A02 độc lập, báo CEO |
