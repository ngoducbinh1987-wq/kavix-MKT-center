# KMC AI Resource Manager (RM)

Điều phối tài nguyên AI **bằng code** (không thêm AI quản lý): bảo vệ thời gian CEO, phục vụ khách đang chờ, giảm chi phí trên mỗi kết quả đạt chuẩn.
Migration `0110` (+ `db/rollback/0110_down.sql`). Code `src/rm/*`, trang `/ai-resources`, API `/api/rm/quota`, bộ thu `deploy/rm/kmc-statusline.mjs`. Test `tests/rm.test.ts`.

## 1. Audit đường gọi model (16/12/2026)

| # | Đường gọi | Chức năng | Kích hoạt | Provider / xác thực | Nơi tính phí, quota chung | Giới hạn hiện hành | Tạm dừng được | RM |
|---|---|---|---|---|---|---|---|---|
| 1 | `src/core/ai/gateway.ts` `generateStructured` | A01 V3.2 native, A02–A11, Sales AI (A01S), CRM care, A12 kiểm soát (GPT), A13 Designer, A14 GPT duyệt ảnh, video vision | worker task, thao tác người dùng, Sales tick | Anthropic / OpenAI, API key trên Vercel | Console Anthropic (credits Max chỉ nếu tổ chức API được liên kết — **chưa xác minh**), OpenAI org | `reserve_budget_v2` (ai:day, ai:month, agent day, campaign), max_cost task, cổng giá trị V3, kill switch | Có | **Kiểm soát** (gate trước giữ chỗ) |
| 2 | gateway `repairJson` | sửa định dạng JSON | tự động khi sai schema | tầng rẻ | như #1 | giữ chỗ + max_cost task | Có | thuộc job #1 (không gate riêng) |
| 3 | `src/core/ai/batch.ts` | Batch API (việc không gấp) | gateway xếp lô | Anthropic / OpenAI | như #1 | giữ chỗ lúc nộp lô | Có | **Kiểm soát** lúc xếp lô |
| 4 | `src/core/ai/agent_loop.ts` | A01 chat có công cụ | CEO chat / việc A01 | Anthropic | như #1 | giữ chỗ từng lượt, max_cost | Có | **Kiểm soát** ở lượt đầu |
| 5 | `src/creative/providers.ts` | tạo/sửa nền ảnh | Creative Studio | OpenAI Images / Gemini | theo ảnh, giá nhập tay | giữ chỗ A13 day | Có | **Kiểm soát** + dự trù lượt A14 |
| 6 | A01 V4 Claude Code trên VPS (Paperclip `claude_local`) | SOP, issue | routine/issue Paperclip, N08 | **Claude Max** (token gói) | quota Max **dùng chung với CEO** | 60 lượt công cụ/phiên, kill switch | Có (Paperclip pause) | **Một phần**: gate ở lượt công cụ đầu; lượt gọi model nằm trong Claude Code, KMC không chặn giữa chừng |
| 7 | Claude Code / claude.ai của CEO | làm việc trực tiếp | CEO | Claude Max | quota chung #6 | quota nhà cung cấp | — | **Ngoài kiểm soát** (chỉ đo qua statusLine) |
| 8 | ChatGPT Plus | dùng tay | CEO | thuê bao | không phải credits API | — | — | **Ngoài phạm vi** |
| 9 | n8n N00–N08, Paperclip | điều phối | lịch | không gọi model trực tiếp (gọi API KMC → đi qua #1) | — | — | Có | gián tiếp qua #1/#6 |

Kiểm tra thêm: không dùng SDK (fetch thô) → **không có retry ẩn**; thử lại chỉ ở worker (`max_attempts` 3 = tối đa 2 retry, tôn trọng `Retry-After`). Hai nguồn cron (pg_cron mỗi phút + Vercel daily) gọi cùng `tick`, việc được nhận bằng lease nên không chạy trùng; bước RM idempotent (khóa gộp trùng, 1 báo cáo/ngày). Gemini chỉ có ở #5 (ảnh), không nhận CRM/giá/cá nhân.

## 2. Nguồn và đo hạn mức
- Tách nguồn: `claude_max`, `anthropic_api`, `openai_api`, `image_api`, `gemini_free`, `cpu_storage`. Không quy đổi % Max sang tiền; không coi ChatGPT Plus là credits API.
- Tài liệu chính thức (đọc 16/12/2026): statusLine `rate_limits.five_hour/seven_day.used_percentage` 0–100, `resets_at` **Unix epoch giây**, chỉ có với Pro/Max/Ultra sau phản hồi đầu tiên, từng cửa sổ có thể vắng và bị bỏ khi qua reset ([statusline](https://code.claude.com/docs/en/statusline)). Claude và Claude Code dùng chung hạn mức; có `ANTHROPIC_API_KEY` thì Claude Code tính phí API ([11145838](https://support.claude.com/en/articles/11145838)). Credits API hằng tháng của Max (100 USD) chỉ cho Messages/Batches API, Agent SDK…, **không** cho Claude Code tương tác; hết hạn cuối chu kỳ; mọi khóa trong tổ chức liên kết dùng chung; hết credits mà có số dư mua/auto-reload thì **vẫn chạy và tính tiền** ([17154008](https://support.claude.com/en/articles/17154008)).
- Mỗi số đo: `VERIFIED` (statusLine) / `MANUAL` (nhập tay, hạn ≤ 6 giờ) / `ESTIMATED` / `UNKNOWN`. Quá 15 phút → ngừng khởi chạy batch Max nặng. 0% hợp lệ; thiếu trường ≠ còn 100%; qua reset chờ số đo mới. Sai tài khoản → bỏ qua.
- Chế độ "chỉ dùng credits" chỉ được coi là có khi CEO tích "Đã xác minh" (không auto-reload/mua thêm). Chưa xác minh → "ngoài credits" hiện **chưa đối soát**.

### Kết nối bộ thu statusLine (tùy chọn, máy CEO)
1. Vercel: thêm `RM_QUOTA_INGEST_SECRET` (≥ 32 ký tự ngẫu nhiên). Không gửi qua chat.
2. Máy CEO: tạo `~/.kmc-rm.env` (quyền 600): `KMC_URL=…`, `RM_QUOTA_INGEST_SECRET=…`, `KMC_RM_ACCOUNT_LABEL=<nhãn tùy chọn>`, `KMC_STATUSLINE_INNER=<lệnh statusLine cũ nếu có>`.
3. Tự sửa `~/.claude/settings.json`: `"statusLine": {"type": "command", "command": "node /đường/dẫn/kmc-statusline.mjs"}` (script không tự sửa cấu hình).
4. Trên `/ai-resources` CEO nhập cùng nhãn ở "Đăng ký tài khoản" (chỉ lưu mã băm).
Script chỉ gửi `rate_limits` + mã băm + mốc đo; ký HMAC, nonce dùng một lần, mốc giờ ±300 s; gửi tách tiến trình, ≤ 1 lần/60 s; không gọi model. Không coi máy CEO là worker luôn online: không có số đo → hoãn batch Max, không suy đoán.

## 3. Chính sách (cấu hình đề xuất — mô phỏng)
P0 CEO/sự cố · P1 khách đang chờ Sales/CRM khẩn · P2 hạn 24 giờ · P3 kế hoạch 7 ngày · P4 bổ sung thư viện · P5 học/thi/benchmark. Ưu tiên do backend gán (`classify`), kế thừa P0/P1 của việc gốc.
- Max tuần: > 60% bình thường; 40–60% giảm 30% khối lượng nền; 25–40% chỉ việc gần hạn; ≤ 25% dừng P3–P5. Giữ 20% phiên 5 giờ cho việc trực tiếp; tối đa 2 việc Max nền/giờ (không chạy bù sau reset). Tỷ trọng hoạch định 50/20/15/10/5 chỉ để báo cáo.
- Cửa sổ (giờ VN): 07–21 ưu tiên CEO (cấm tự chạy batch Max nặng); 22–01 thiết kế; 01–02 GPT duyệt; 03:30–05 sửa; 05–05:30 GPT duyệt lại; 06:30 báo cáo. Sales và API có nguồn riêng chạy theo SLA.
- API nền/ngày = max(0, (số dư khả dụng − giữ chỗ chưa phản ánh − bảo vệ P0/P1 − dự phòng) / số ngày còn lại kể cả hôm nay), lấy min với trần còn lại. Lưu một lần đầu ngày ở `kmc.budgets` phạm vi `ai:bg:<nguồn>:day` (`approved_by = system:rm`, chỉ chặt hơn trần CEO). Đổi số dư: chỉ tính lại phần còn lại.
- Ảnh: GPT là bên duyệt duy nhất; thiếu quỹ/GPT lỗi → `PENDING_GPT_REVIEW` (đã có ở Creative Studio); ảnh mới phải dự trù lượt A14; tối đa 2 vòng sửa; đủ 30 ngày thư viện thì dừng ảnh dự phòng.
- Cảnh báo quỹ 50/75/90/100% trong KMC (`rm_fund_alert`, không email); ≥ 90% ngừng P4–P5; 100% chặn giữ chỗ mới.

## 4. Cơ chế thực thi
`decide()` (thuần) → thứ tự: quyền/loại dữ liệu → dừng khẩn/chế độ → trùng → provider/giá → thời hạn → quota → ngân sách → đồng thời (1 nặng + 1 nhẹ cho việc nền). Kết quả RUN/DEFER/BLOCK/HUMAN_HANDOFF + `reason_code`, `next_check_at`, giải thích tiếng Việt, ghi `kmc.rm_decisions` (không lưu prompt/nội dung khách/khóa).
`gate()` gọi trước mọi giữ chỗ. Giữ chỗ vẫn là `reserve_budget_v2` (nguyên tử, khóa dòng, mọi trần trong một transaction, không giữ transaction khi chờ mạng); ENFORCE thêm phạm vi `ai:bg:*`. Timeout chưa rõ phí → `unknown` (chặn chi tiếp tới khi đối soát); giữ chỗ quá 30 phút → reaper đánh dấu `unknown`; nhà cung cấp từ chối → trả chỗ. Worker: lease/heartbeat/dead-letter sẵn có; `RM_DEFER` → xếp lại đúng `next_check_at`, không tốn lượt thử (giữ nguyên đầu vào = checkpoint); `RM_BLOCK`/`RM_HANDOFF` → chặn, báo người. Sales AI lỗi/hoãn → `handover` cho nhân viên, không gửi câu bịa.

## 5. Chế độ triển khai
`org_settings.resource_manager.mode`: **OFF** (không làm gì; cũng là trạng thái khi chưa áp 0110) / **SHADOW** (mặc định sau 0110: chỉ ghi quyết định dự kiến, không đổi luồng, lỗi RM không chặn) / **ENFORCE** theo nhóm `max`, `api_background`, `creative`, `sales` (lỗi RM → chặn, fail closed). Chỉ CEO đổi chế độ/nhóm, nhập số dư, đăng ký tài khoản, mở lại sau dừng khẩn. CEO/Admin: Auto · Ưu tiên CEO · Tiết kiệm · Tạm dừng việc nền · Tiếp tục · Dừng khẩn (gõ DUNG, chọn phạm vi). Audit trước/sau ở `audit_logs` (`rm.*`).

**Giới hạn đã biết:** phiên A01 do CEO giao qua Paperclip chưa tách được với routine nền → chưa nên bật ENFORCE nhóm `max` trước khi gắn cờ nguồn issue. Không có API đọc số dư/credits Anthropic → số dư là MANUAL.

## 6. Rollback
- Tắt nhanh: `/ai-resources` → OFF (hoặc `update kmc.org_settings set value = jsonb_set(value,'{mode}','"off"') where key='resource_manager'`).
- Gỡ hẳn: sao lưu `rm_decisions`/`rm_quota_snapshots` rồi chạy `db/rollback/0110_down.sql`. Sổ chi phí (`llm_calls`, `budgets`, `cost_reservations`) không bị đụng; dòng `ai:bg:*` bị thu hồi duyệt, không xóa. Code tự về OFF khi không có dòng cài đặt.
