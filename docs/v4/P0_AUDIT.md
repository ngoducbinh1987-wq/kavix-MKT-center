# P0 — Audit hệ thống và kiểm chứng Subscription-First

Ngày: 11/12/2026. Nguồn số liệu: Supabase production `efjtciauswcucbteyxaa` (chỉ đọc, truy vấn SELECT), mã nguồn nhánh `dev` @ 7cc5007, tài liệu chính thức (link ở mục 3).
Không sửa dữ liệu production. Không gọi AI trả phí.

## 1. Hiện trạng thật (production)

| Hạng mục | Số liệu thật 11/12/2026 | Ghi chú |
|---|---|---|
| Lead | 2 dòng (`kmc.leads`) | Chưa có lead thật đủ điều kiện |
| Báo giá / đơn hàng | 0 / 0 | `kmc.quotes`, `kmc.orders` trống |
| Data khách chung | 7.499 (`customer_master`), 70 loại trừ (đã mua Heizka) | Nguồn: Google Sheet + lead + A07 |
| Doanh nghiệp tìm được | 76 hồ sơ, 92 bằng chứng | Chưa phân tầng Signal/Prospect/Verified |
| Tín hiệu thị trường | 41 (`market_signals`) | |
| Nhiệm vụ | 541 (`tasks`), 7.595 quyết định A01 (`a01_decisions`) | |
| Agent cũ | 11 mã A01–A11, gộp thành 7 vị trí P1–P7 (V3) | `agent_configs` 56 dòng |
| Kỹ năng | 10 kỹ năng tiếng Việt (`src/v3/skills.ts`), nạp theo bước, tối đa 2 | Từ marketingskills (MIT) |
| SOP | Chưa có SOP registry. Quy trình nằm rải trong code workflow W01–W26 + cổng duyệt | Cần chuẩn hóa 12 SOP (P2) |
| State machine | `kmc.tasks` có trạng thái riêng (queue/lease/retry/DLQ), không trùng 12 trạng thái V4 | P2 |
| Paperclip | Đang chạy trên VPS riêng, `orchestrator = paperclip`. Adapter **HTTP → KMC**; KMC tự gọi Anthropic API. 17 heartbeat/7 ngày | Paperclip chưa chạy Claude Code |
| n8n | Đang chạy (N01, N03, N06 có lượt chạy 10–11/12). 8 workflow N00–N07 trong repo | N01 báo "vòng tự chủ ngừng 72–102 phút" ngày 10/12 |
| Quảng cáo Meta | 1 chiến dịch ACTIVE (tin nhắn nhà thầu & NCC PCCC, 2 nhóm 49.000 + 26.000 đ/ngày), 6 quảng cáo ACTIVE | Trần CEO duyệt 75.000 đ/ngày. **Không chạm** |
| Quảng cáo Google | Chiến dịch Search F120 PAUSED, ngân sách 100.000 đ/ngày | Trần thử 700.000 đ/7 ngày |
| Kill switch | 5 cờ (`all`, `ads`, `channel:*`) đều tắt (hệ thống đang chạy) | Giữ nguyên |
| Người dùng KMC | 1 (CEO) | Chưa có tài khoản Sales |

## 2. Chi phí AI thật (sổ `kmc.llm_calls`)

- Từ 06/12 đến 11/12/2026: **703 lượt, 709.410 đ**, 93 lượt lỗi (13,2%).
- Toàn bộ qua **Anthropic API trả phí** (khóa `ANTHROPIC_API_KEY`). OpenAI chưa cấu hình. Không dùng subscription.
- Theo ngày: 06/12 14.536 đ · 07/12 74.216 đ · 08/12 58.830 đ · 10/12 10.888 đ · **11/12 550.941 đ**.
- 11/12: thi tuyển A01 (CEO duyệt 600.000 đ) = 321.827 đ (`exam_direct` + `exam_judge`). Phần vận hành còn lại **229.114 đ trong 1 ngày**, chủ yếu `a01_native_assign` (102 lượt, 146.125 đ) và `a01_brain` (19 lượt, 46.401 đ) — A01 V3.2 bật lúc 20:48 dùng Sonnet/Opus.
- Trần đang cài: `ai:month` 2.000.000 đ (đã dùng 709.910 đ), Opus riêng 300.000 đ/tháng.

**Kết luận chi phí:** nhịp chi của A01 V3.2 (~229.000 đ/ngày khi CEO giao việc nhiều) vượt xa mục tiêu V4 (API ≤ 100.000 đ/tháng). Đây là lý do chính để chuyển A01 sang subscription. Chưa đủ dữ liệu để biết nhịp chi trung bình khi không có thi và CEO giao ít việc → đo tiếp 3–5 ngày.

## 3. Kiểm chứng subscription (nguồn chính thức, đọc 11/12/2026)

| # | Câu hỏi | Claude Max 100 USD | ChatGPT Plus 20 USD |
|---|---|---|---|
| 1–2 | Quyền lợi | 5× Pro mỗi phiên; giới hạn đặt lại mỗi 5 giờ; có thể có trần tuần/tháng; dùng chung Claude và Claude Code ([support](https://support.claude.com/en/articles/11014257-about-claude-s-max-plan-usage)) | Codex "Expanded usage", bảng hạn mức theo model, "Weekly limits may also apply" ([Codex pricing](https://chatgpt.com/codex/pricing/)) |
| 3 | API credit đi kèm | **Không** (trang Max không nêu; API tính riêng ở Console) | **Không** (API key = "Usage-based", tính riêng) |
| 4–5 | Tích hợp Paperclip | Có adapter chính thức `claude_local`: chạy Claude Code CLI trên máy Paperclip, nhận "Claude subscription login" ([docs](https://docs.paperclip.ing/reference/adapters/claude-local)) | Có adapter `codex_local`: chạy `codex exec --json`, kế thừa đăng nhập ChatGPT của máy chủ, có device login ([docs](https://docs.paperclip.ing/reference/adapters/codex-local)) |
| 6 | Headless, server | Có: `claude setup-token` tạo token 1 năm, đặt `CLAUDE_CODE_OAUTH_TOKEN`, dùng "for CI pipelines, scripts" ([auth](https://code.claude.com/docs/en/authentication.md)) | Kỹ thuật làm được (auth.json, tự làm mới token). OpenAI khuyên: "Use API key authentication for programmatic Codex CLI workflows, such as CI/CD jobs" ([auth](https://learn.chatgpt.com/docs/auth)) |
| 7 | Tự động, thương mại | Max theo Consumer Terms: cấm truy cập "automated or non-human means" trừ API key hoặc nơi Anthropic cho phép rõ ([terms §3](https://www.anthropic.com/legal/consumer-terms)). Claude Code cho phép người dùng tự đăng nhập bản CLI nguyên gốc bằng subscription của mình; hạn mức quảng cáo "assume ordinary, individual usage"; nhà phát triển dùng Agent SDK phải dùng API key ([legal](https://code.claude.com/docs/en/legal-and-compliance.md)) | Terms of Use (01/01/2026) cấm "Automatically or programmatically extract data or Output" ([terms](https://openai.com/policies/row-terms-of-use/)). Token Codex cho "schedulers" chỉ có ở workspace doanh nghiệp, không có ở Plus |
| 8 | Hạn mức thật | Không công bố số token. Hiển thị "chưa xác định" cho đến khi đo | Không công bố đơn vị thời gian rõ. "Chưa xác định" |
| 9 | Duy trì phiên | `claude_local` lưu session ID, tự resume; lỗi thì mở phiên mới | `codex_local` giữ chuỗi `previous_response_id` |
| 10 | Phục hồi xác thực | Token setup-token 1 năm; `claude auth status --text` báo ngày hết; hết hạn → lỗi "Login expired", phải đăng nhập lại bằng trình duyệt | Tự làm mới token; mất đăng nhập → device login lại |
| 11 | CEO tắt máy | Được, nếu CLI chạy trên VPS Paperclip (không chạy trên máy CEO) | Được, cùng điều kiện |
| 12 | Chi phí/nhiệm vụ | Phí cố định 100 USD ≈ 2.650.000 đ/tháng (tỷ giá 26.500 trong `model_prices`). Chi phí biên 0 đ trong hạn mức; **chưa đo** được số nhiệm vụ/tháng | Phí cố định 20 USD ≈ 530.000 đ/tháng. Chưa đo |

### Kết luận P0 về subscription

1. **Claude Max cho A01: khả thi về kỹ thuật, có rủi ro điều khoản ở mức vừa.** Đường hợp lệ duy nhất là chạy **Claude Code CLI nguyên gốc** trên VPS, chính CEO đăng nhập (`claude setup-token`), Paperclip gọi qua `claude_local`. KMC (Vercel) **không được** dùng token subscription để gọi thẳng API — đó là đường bị cấm. Rủi ro: dùng 24/7 cho doanh nghiệp vượt "ordinary, individual usage"; Anthropic có quyền hạn chế tài khoản mà không báo trước. Tài khoản Max này cũng là tài khoản CEO dùng làm việc hằng ngày.
2. **ChatGPT Plus cho A02: không khuyến nghị.** Chạy Codex tự động bằng đăng nhập Plus mâu thuẫn với khuyến nghị chính thức (API key cho chạy tự động) và điều khoản cấm lấy Output tự động. Phương án hợp lệ: A02 dùng **OpenAI API trả phí**, chỉ kiểm toán theo rủi ro.
3. Ước tính A02 bằng API (giả định 40 lượt/tháng, mỗi lượt 20.000 token vào + 3.000 token ra, giá trong `kmc.model_prices` đã xác minh 06/12/2026, tỷ giá 26.500): gpt-6.2-sol ≈ 1.855 đ/lượt → **74.200 đ/tháng**; gpt-6.1-terra ≈ 464 đ/lượt → 18.550 đ/tháng. Nằm trong mức API 0–100.000 đ/tháng. Cần CEO duyệt.
4. Tổng chi phí sở hữu dự kiến: subscription 120 USD ≈ 3.180.000 đ/tháng (không phải 0 đ) + phát sinh (API A02 ≤ 100.000 đ + VPS hiện có). Chi phí VPS hiện tại: **chưa xác minh** (cần CEO cho biết nhà cung cấp/giá).

## 4. PoC — trạng thái

| Bước PoC | Trạng thái | Vì sao |
|---|---|---|
| Paperclip kích hoạt Claude | **Chặn** | Cần CEO: (a) quyền SSH VPS hoặc tự chạy lệnh cài Claude Code; (b) CEO chạy `claude setup-token` bằng tài khoản Max (chỉ CEO đăng nhập được) |
| Claude đọc Supabase có quyền | Sẵn sàng thiết kế | Cần vai trò chỉ đọc riêng cho A01 (migration P1, có rollback) |
| Dùng Marketing Skill | Sẵn sàng | Skills hiện có xuất ra thư mục skill cho Claude Code (P1) |
| Claude tạo việc cho n8n | Sẵn sàng | Qua `/api/v3/automation/*` có mã bí mật |
| n8n chạy việc an toàn | Sẵn sàng | Workflow thử không ghi ra ngoài |
| GPT kiểm tra độc lập | **Chặn** | Chờ CEO chọn phương án A02 (mục 3) và cấp `OPENAI_API_KEY` |
| KMC ghi chi phí, thời gian, bằng chứng | Sẵn sàng | Sổ `llm_calls` + `orchestrator_heartbeats` |

Không chạy PoC bằng dữ liệu giả. PoC sẽ chạy ngay khi có quyền ở trên.

## 5. Danh sách KEEP / REUSE / REFACTOR / DISABLE / REMOVE

| Thành phần | Quyết định | Lý do |
|---|---|---|
| Supabase schema `kmc`, CRM, `customer_master`, lead, công ty, lịch sử, bộ nhớ | KEEP | Dữ liệu thật, không xóa |
| Cổng duyệt CEO, trần ngân sách ads/AI, kill switch, RLS, audit_logs, outbox | KEEP | Cơ chế an toàn chi tiêu hiện tại (spec XIV) |
| Adapter Google Ads v26, Meta v25, ads engine, waste-v1 | KEEP | Đang chạy chiến dịch thật |
| Hàng đợi `kmc.tasks` (lease, retry, DLQ, SKIP LOCKED) | REUSE | Nền cho state machine V4 |
| `src/v3/skills.ts` (10 kỹ năng) | REUSE → REFACTOR | Mở rộng thành 12 Skill đủ 8 mục (P2) |
| `src/core/ai/gateway.ts` (giá, trần, cache, batch, sổ chi phí) | REFACTOR | Thêm tầng subscription → API → hoãn; quota "chưa xác định" (P1) |
| `src/v32/*` A01 native (vòng gọi công cụ) | REFACTOR | Bộ công cụ có kiểm soát giữ lại, chuyển thành MCP/tool cho Claude Code (P1) |
| Paperclip: 7 vị trí P1–P7, HTTP adapter | REFACTOR | Còn 2 agent: A01 (`claude_local`), A02. Vị trí cũ → standby |
| n8n N00–N07 | REUSE | Bổ sung idempotency/DLQ/evidence theo chuẩn XI (P3) |
| Agent cũ A02–A11 (handler `src/agents/*`) | DISABLE (standby) | Không gọi thường ngày; giữ để rollback (spec VII) |
| W26 thi tuyển (`exam_*`), benchmark chạy trên production | DISABLE | Tốn 321.827 đ/lượt; benchmark V4 chạy ngoài production (spec XVIII) |
| Lịch KMC tự chạy song song Paperclip | REMOVE sau khi V4 ổn định | Một bộ điều phối duy nhất |
| Kiến thức nạp sẵn mọi lượt (V2) | REMOVE (đã thay ở V3) | — |

## 6. Rủi ro và việc cần CEO

1. Chọn phương án AI cho A01 và A02 (thẻ quyết định trong thread).
2. Cấp quyền VPS Paperclip (SSH hoặc CEO tự chạy script cài).
3. CEO tự chạy `claude setup-token` trên VPS (không gửi token qua chat).
4. Cân nhắc nhịp chi A01 V3.2 trên API (~229.000 đ/ngày 11/12). Đề xuất: giữ trần hiện tại, theo dõi; không tự tắt vì CEO vừa duyệt bật.
5. Giá VPS hiện tại để tính tổng chi phí sở hữu.
6. Cơ sở pháp lý dùng data khách Kavix/Heizka/IHN cho quảng cáo (spec XX) — chưa có văn bản trong repo.
