# KMC V4.3 — AI Creative Studio

Branch `claude/project-thread-pwvp65` · Migration `0100_creative_studio.sql` (+ `db/rollback/0100_down.sql`) · Code `src/creative/*` · Trang `/creative` (8 tab).
Tiến độ: `KMC_V4_3_CREATIVE_PROGRESS.md` · Quyết định: `DECISIONS.md` · Benchmark: `BENCHMARK.md`.

## 1. Audit trước khi làm (16/12/2026)

| Có sẵn trong KMC | Tái dùng thế nào |
|---|---|
| `kmc.media_assets` (V-Video 0070) + trigger kiểm duyệt | Thư viện ảnh dùng chung; thêm cột (sha256, phash, category, origin, rights, creative_doc_id…) chứ không tạo bảng thư viện mới |
| Cổng AI `generateStructured` + ngân sách `budgets` + kill switch | A13/A14 gọi qua cổng có sẵn: đặt chỗ ngân sách trước khi gọi, thiếu giá/ngân sách → không gọi (fail closed) |
| `agent_configs` có phiên bản, `audit_logs`, RLS theo org, `withOrg` | Thêm A13, A14; mọi ghi đều qua `withOrg` + audit |
| MES BMT (chỉ đọc), `claims` đã duyệt | Nguồn số liệu duy nhất cho chữ trên ảnh; kiểm tra code chặn số/chứng nhận không có nguồn |
| `content_items` / approvals / publications | "Dùng cho nội dung" gắn ảnh đã duyệt vào bài, không tạo luồng đăng mới |
| RBAC: content.read / content.edit / knowledge.approve / budget.set / agent.config | Dùng lại, **không thêm quyền** |
| sharp (có sẵn qua Next.js) | Dựng ảnh, chỉnh ảnh — thay ImageMagick, không thêm dịch vụ |

## 2. Gap Analysis (ngắn)

| Hạng mục yêu cầu | Trước V4.3 | Sau V4.3 |
|---|---|---|
| Creative Studio + 8 chế độ | Không có | `/creative` 8 tab; 8 mode (`MODES`) |
| Designer brief + 3 concept trước khi dựng | Không | `designer.ts`: brief có cấu trúc, 3 concept khác template/phong cách, chọn 1; Claude khi cờ bật, không thì theo quy tắc (0 đ) |
| Template Engine ≥ 15 | Không | 16 template × 6 khổ chuẩn + tùy chỉnh (320–4096 px) |
| 15 phong cách | Không | 15 style (`styles.ts`) |
| Trình chỉnh sửa ảnh | Không | `CreativeEditor.tsx`: zoom/pan, kéo/scale, xoay, lật, căn, undo/redo, lớp (ẩn/khóa/thứ tự), vùng chọn, trước/sau, lịch sử phiên bản, khôi phục, xuất PNG/JPG/WebP, lệnh tiếng Việt; mỗi lần lưu = 1 phiên bản mới |
| GPT Review Center | Không | Rubric 100 điểm (8 tiêu chí), ngưỡng 90/80, hard fail, tối đa 2 lần sửa tự động, duyệt gắn với SHA-256 tệp |
| Media Library | Chỉ tư liệu video | 14 nhóm, tìm tiếng Việt, chống trùng SHA-256 + pHash, quyền sử dụng, ảnh thật/AI tách bạch, backlog thiếu ảnh |
| Brand / Product Asset | Không | Brand kit có phiên bản (duyệt mới dùng), logo gốc, ảnh tham chiếu sản phẩm + mặt nạ (duyệt) |
| Product Lock | Không | Sản phẩm luôn là ảnh thật ghép bằng code; đối chiếu điểm ảnh sau dựng (lệch ≤ 2,5/255, che ≤ 0,5%) |
| Creative Learning | Không | Thu phản hồi + hiệu quả → đề xuất Playbook có phiên bản, chỉ áp dụng khi người duyệt |
| Resource Manager | Ngoài phạm vi | Chỉ có giao diện: `claimCreativeJob` / `completeCreativeJob` (`kmc.creative_claim_job`) |

## 3. Kiến trúc

```
Yêu cầu (UI / batch) → A13 Designer (brief + 3 concept; Claude hoặc quy tắc)
  → validateDesign (bỏ số/chứng nhận không có nguồn, template đủ dữ liệu)
  → buildDoc (template + style + brand kit) → renderDoc (sharp; sản phẩm = ảnh thật)
  → Product Lock (đối chiếu điểm ảnh) + 17 kiểm tra code (khổ, logo, chồng lấn, lề, tương phản, đọc trên điện thoại, số liệu, chứng nhận, cam kết…)
  → A14 Art Director (GPT Vision, chấm độc lập) → quy tắc quyết định cố định → (sửa tự động ≤ 2) → người duyệt nếu cần
  → Thư viện (approved gắn SHA-256) → dùng cho nội dung / đăng (luồng hiện có)
```

- **A13 Creative Designer = Claude** (`agent_configs` A13, provider null → dùng định tuyến mặc định của cổng AI). Không tự duyệt: trigger DB chặn A13 ghi kết quả kiểm duyệt.
- **A14 Art Director = OpenAI** (A14, `openai`). Chỉ A14 ghi được kết quả `reviewer='openai'`.
- Ảnh AI (OpenAI Images / Gemini) **chỉ làm nền**; sản phẩm, logo, chữ luôn dựng bằng code. Ảnh nhà máy/công trình/thử nghiệm phải là ảnh thật; nền AI bị gắn nhãn "Ảnh minh họa".

### Quy tắc quyết định kiểm duyệt (code, không phải GPT tự quyết)
- Hard fail hoặc kiểm tra code có lỗi chặn → REJECTED. Tổng < 80 → REJECTED.
- 80–89 hoặc có lỗi nghiêm trọng → REVISION_REQUIRED (tối đa 2 vòng sửa tự động, trần cứng trong code).
- ≥ 90, không hard fail → APPROVED, trừ khi GPT/Product Lock yêu cầu người xem → HUMAN_REVIEW_REQUIRED.
- "Approved" gắn với SHA-256 của tệp; sửa ảnh = tệp mới = phải duyệt lại.

## 4. Cấu hình

### Cờ (`org_settings` key `creative_studio`) — mặc định TẮT
| Cờ | Ý nghĩa | Ai bật |
|---|---|---|
| `enabled` | Mở Creative Studio | agent.config (ceo, admin) |
| `ai_editing` | A13 Claude viết brief/concept + lệnh sửa bằng AI (trả phí) | budget.set (ceo) |
| `ai_generation` | Tạo nền bằng AI (trả phí) | budget.set (ceo) |
| `gpt_review` | A14 GPT kiểm duyệt (trả phí) | budget.set (ceo) |
| `batch` | Sản xuất hàng loạt | agent.config |
| `learning` | Học tập sáng tạo (đề xuất Playbook) | agent.config |

Thiếu cờ/ngân sách/giá → **không gọi AI**, dùng quy tắc (0 đ) hoặc ảnh ở trạng thái "Chờ GPT".

### Biến môi trường (máy chủ; không đưa vào repo)
| Biến | Dùng cho | Thiếu thì |
|---|---|---|
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | Lưu ảnh vào Supabase Storage | Lưu ảnh trong DB (`kmc.creative_blobs`, trần 150 MB) |
| `OPENAI_API_KEY` | A14 + (tùy chọn) tạo nền OpenAI Images | A14 không chạy, ảnh "Chờ GPT" |
| `GEMINI_API_KEY` | (tùy chọn) tạo nền Gemini | Không dùng Gemini |

### Ngân sách (tab Thương hiệu & Cài đặt → do CEO đặt)
- `ai:agent:A13:day`, `ai:agent:A14:day` (cùng `ai:day`, `ai:month` có sẵn). Chưa đặt → fail closed.
- Nhà cung cấp ảnh: model + **giá/ảnh do người xác minh** (không phải agent). Thiếu → không tạo ảnh AI.

## 5. Hướng dẫn CEO (ngắn)
1. Bật `enabled` (tab Thương hiệu) → dùng ngay bằng quy tắc, 0 đ.
2. Tải logo/brand kit, duyệt màu chính thức (RAL 6037 hiện chỉ là tham chiếu; chưa có HEX được duyệt).
3. Tải ảnh sản phẩm gốc nền đồng màu cho từng SKU → tạo mặt nạ → duyệt tham chiếu (quyền knowledge.approve).
4. Muốn AI thật: đặt ngân sách A13/A14, nhập giá đã xác minh, bật cờ trả phí.
5. Tạo ảnh (tab Tạo mới) → sửa (tab Chỉnh sửa) → gửi kiểm duyệt → duyệt ở tab Kiểm duyệt → "Dùng cho nội dung".

## 6. Resource Manager (tương lai — chỉ giao diện)
- `kmc.creative_jobs` + `kmc.creative_claim_job(worker, lease_seconds, types[])`: SKIP LOCKED, tôn trọng kill switch, phụ thuộc giữa job.
- TS: `claimCreativeJob(c, worker, types, lease)` / `completeCreativeJob(c, jobId, worker, ok, result, costVnd, error)` trong `src/creative/backlog.ts`.
- Batch: `stageBatch` (job ở `needs_confirmation`) → người xác nhận (`confirmStagedBatch`, từ chối agent và chi phí chưa biết) → `processBatch` (cô lập lỗi, thử lại có giới hạn).

## 7. Kiểm thử
- Unit/integration: `tests/creative_render|studio|library|flow|benchmark.test.ts` (cần DB kiểm thử như README gốc).
- Giao diện: `APP_ENV=test DATABASE_URL=<db test> npx tsx tests/ui/creative_setup.ts` → `next start -p 3100` → `BASE_URL=http://localhost:3100 npx tsx tests/ui/creative.ts`.

## 8. Rollback
- Tắt cờ `creative_studio.enabled` (tức thời, không mất dữ liệu).
- Gỡ code: revert PR. DB: `db/rollback/0100_down.sql` (xóa bảng creative_* và cột mới của media_assets — **mất dữ liệu Creative**, cần CEO duyệt + backup trước).

## 9. Nguồn kỹ năng (pin commit, giấy phép) — xem `NOTICE`
anthropics/skills canvas-design (Apache-2.0), fal-ai-community/skills commercial (MIT), MarkusBitterman/claude-imagemagick-plugin (Apache-2.0, chỉ lấy nguyên tắc; dùng sharp), JimLiu/baoyu-skills baoyu-image-gen v2.2.0 (MIT, chọn lọc), Kavix Brand Design + Kavix Product Fidelity (nội bộ). Phông Be Vietnam Pro (SIL OFL 1.1).
