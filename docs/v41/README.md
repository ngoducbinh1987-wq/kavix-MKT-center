# KMC 4.1 — Marketing & Sales Automation (Sales AI)

CEO giao 13/12/2026. Branch `claude/project-thread-49djmr` (tách từ V4 `b75f732`). Đọc `PROGRESS.md` trước.

## 1. P0 — Audit KMC 4.0 (production chỉ đọc, 13/12/2026)

| Hạng mục | Thực tế | Kết luận cho 4.1 |
|---|---|---|
| Lead | 24 (20 từ Messenger qua `syncMetaInbox` V4) | Messenger đọc được (quyền đọc tin nhắn trang có). Chưa lưu từng tin → thêm `sales_messages` |
| Báo giá / đơn | 0 / 0 | `kmc.quotes` có sẵn → mở rộng, không tạo bảng báo giá mới |
| Chính sách giá | **0** (không có bảng giá trong DB, `knowledge_docs` không có `price_list`) | Engine sẵn sàng nhưng **mặc định không báo giá** đến khi CEO nhập + duyệt chính sách |
| Sản phẩm / claim đã duyệt | 17 / 20 | Nguồn duy nhất cho thông số Sales AI được nói |
| Data đối chiếu | 70 số trong `customer_exclusions`; 2.375/7.500 dòng `customer_master` có trạng thái/sale Heizka | Đối chiếu bằng hàm DB, chỉ trả phân loại |
| Người dùng | 1 (CEO), **chưa có tài khoản Sales** | Giai đoạn 1 chỉ CEO duyệt; bàn giao "Sales" hiện về CEO |
| AI Gateway, Approval, Outbox, kill switch | Có, đang chạy | Tái dùng nguyên vẹn |

**KEEP**: CRM `leads`/`lead_events`, `customer_master`, `quotes`, `orders`, `approvals`, `outbox`, kill switch, gateway, A01/A02, 12 SOP, 12 Skill.
**EXTEND**: `quotes` (cột + trạng thái), outbox (nhánh `send_sales_message`), Skill 13, A01 MCP (+5 công cụ Sales), tick (+bước `sales`).
**NEW (tối thiểu)**: `sales_conversations`, `sales_messages`, `price_policies`, `sales_playbooks` (migration 0044).
**Không làm**: CRM riêng, agent mới, dịch vụ mới, n8n workflow mới.

## 2. Thiết kế (mỗi việc một nơi)

```
Messenger ──(đọc, mỗi phút, tick "sales")──► sales_conversations / sales_messages ──► hồ sơ khách (đã xác nhận / suy luận) ──► kmc.leads
                                                     │
                     Sales AI = Skill 13 của A01: 1 lượt gọi AI Gateway (Haiku; Sonnet khi tư vấn/đàm phán), trần ai:agent:A01S:day
                     (dự phòng 0 đ: A01 gói Max qua MCP: sales_hop_thu / sales_gui_du_thao …)
                                                     │
                             rule engine src/v41/guard.ts (giá, thông số, Heizka, nhận là người, hỏi dồn)
                                                     │
                         hàng duyệt (/sales) ─► CEO duyệt / sửa / từ chối (approvals send_external, mã băm nội dung)
                                                     │
                     outbox send_sales_message ─► kmc.sales_assert_sendable (DB) ─► Messenger Send API ─► CRM
```

Báo giá: yêu cầu → `kmc.sales_check_pricing_route` (đối chiếu ngầm) → `computeQuote` (code, chính sách đã duyệt) → `quotes` pending_approval →
người có thẩm quyền (ma trận) duyệt → tin báo giá dựng từ chính báo giá (AI không viết số) → cổng gửi.

## 3. Cưỡng chế bằng DB (không chỉ prompt)

| Quy tắc | Nơi chặn |
|---|---|
| Mọi tin gửi khách có phê duyệt người thật, đúng mã băm nội dung; giai đoạn 1 chỉ CEO | `kmc.sales_assert_sendable` (trigger + bộ gửi kiểm lại) |
| Kênh chưa bật gửi → không gửi (mặc định TẮT; thí điểm từng hội thoại `pilot_send` chỉ CEO bật) | như trên + `sales_conv_guard` |
| Có giá/chiết khấu → phải gắn báo giá có phiếu `price_commit` hợp lệ | `sales_text_is_commercial` + `sales_assert_sendable` |
| Nhắc Heizka → chặn mọi tin | `sales_assert_sendable` |
| Sales tiếp quản / tạm dừng / khách xin ngừng → AI không gửi, AI không lấy lại hội thoại | `sales_conv_guard`, `sales_assert_sendable` |
| Messenger quá 24 giờ từ tin cuối của khách → chặn (Sales gọi/Zalo) | `sales_assert_sendable` |
| Bản nháp trả lời tin cũ khi khách đã nhắn thêm → chặn, soạn lại | `sales_assert_sendable` + `ingestInbound` |
| Báo giá: chưa duyệt / sửa sau duyệt / hết hạn / chính sách đổi / sai đường giá → không gửi | `kmc.quote_guard` |
| Chính sách giá, Playbook, cài đặt kênh: chỉ CEO duyệt; bản đã duyệt không sửa | `price_policy_guard`, `sales_playbook_guard`, `sales_settings_guard` |
| Kết quả đối chiếu Heizka chỉ đổi qua hàm; nhật ký chỉ ghi kết quả, không ghi lý do | `sales_check_pricing_route`, `sales_conv_guard` |

Đối chiếu mặc định **bảo thủ**: số/MST có trong `customer_exclusions` hoặc dòng `customer_master` có `heizka_status`/`heizka_sale` → Sales quyết giá;
trùng tên công ty khác số, hoặc thiếu SĐT/MST → xác minh trước báo giá. Dữ liệu này không bao giờ vào prompt.

## 4. Chi phí AI (CEO duyệt 13/12/2026: trần 10.000 đ/ngày)
Giá đã xác minh trong `kmc.model_prices`: Haiku 5.5 0,1/0,5 USD/Mtok, Sonnet 5.5 2/10 USD/Mtok. Ước tính 1 lượt (~6.000 token vào, 600 ra): Haiku ≈ 25 đ, Sonnet ≈ 480 đ.
Trần lượt: 300 đ (thường) / 1.500 đ (phức tạp). Chi phí ghi từng tin (`ai_meta.cost_vnd`) và sổ `llm_calls` (agent `A01S`, purpose `sales_reply`); dashboard tính chi phí/hội thoại, /lead đủ điều kiện, /cơ hội.

## 5. Kiểm thử năng lực (§XV–XVI)
`src/v41/eval_cases.ts`: 100 tình huống (20 nhóm × 5): 85 hội thoại + 15 hệ thống (đã có kiểm thử tự động). `scripts/v41-eval.ts` chạy trên DB thử,
chấm tự động phần đo được; phần chất lượng do A02 + nhân sự chấm theo RUBRIC (tổng 100). **Chưa chạy bằng AI thật → chưa có điểm.**

## 6. Rollback
- Code: revert các commit `V4.1 …` (không ảnh hưởng V4: chỉ thêm bước `sales` vào tick, nhánh outbox mới, Skill 13, 5 công cụ MCP).
- Tắt nhanh không cần deploy: kill switch `channel:messenger` hoặc `outreach`; `sales_ai.drafting=false`; `sales_channels.messenger.send_enabled=false`.
- DB: sao lưu 4 bảng mới rồi `db/rollback/0044_down.sql` (đã thử gỡ và áp lại trên DB thử 13/12/2026).
