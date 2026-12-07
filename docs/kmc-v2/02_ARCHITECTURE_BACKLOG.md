# KMC V2 — Kiến trúc và Backlog

Giữ toàn bộ nền tảng KMC 2.0 (hàng đợi việc, worker mỗi phút, vòng tự chủ 15 phút, cổng AI có hạn mức, phê duyệt). V2 thêm 4 khối, đều chạy bằng SQL/rule; AI chỉ được gọi khi một việc cụ thể cần viết hoặc phân tích văn bản.

```
pg_cron (1 phút) → /api/cron/tick → engine (15 phút)
   ├─ health      : tick, việc kẹt, dead letter, lỗi AI  → tự phục hồi có giới hạn → báo CEO nếu không tự xử được
   ├─ weekly plan : thứ Hai, từ mục tiêu tuần + phễu + chiến dịch → kế hoạch tuần (kmc.plans) → giao việc theo chức danh
   ├─ detectors   : lead/báo giá/mẫu quá hạn, mục tiêu chậm, CHIẾN DỊCH KHÔNG ĐẠT KPI
   └─ actions     : notify | workflow | code  (vượt quyền → approvals cho CEO)
```

## Khối 1 — Chuỗi doanh thu (migration 0020)
- `kmc.campaigns`: thêm `utm_campaign` (khóa ghép UTM), `product_line`, KPI mục tiêu `target_leads`, `target_cpl_vnd`, `target_revenue_vnd`.
- `kmc.leads`: thêm `campaign_id`; giai đoạn mới `rfq` (khách yêu cầu báo giá), nằm giữa qualified/assigned và quoted.
- `kmc.orders`: thêm `campaign_id` (gán theo lead), `order_date`.
- Chi phí chiến dịch: `kmc.metrics_daily` (metric `spend`, có `source_ref`), nhập từ GA4/Google Ads, CSV Meta Ads hoặc Sales/CEO nhập tay. Không có dòng = chưa đo (N/A), không phải 0.
- View `kmc.v_campaign_funnel` (security_invoker): chi phí, lead, lead đủ điều kiện, RFQ, cơ hội, đơn, doanh thu, CPL, CAC, ROAS, tỉ lệ chuyển đổi từng bước, số đại lý có đơn.
- Lead mới từ form tự gắn chiến dịch theo `utm_campaign`.

Định nghĩa (ghi trong code `src/core/crm/funnel.ts`):
- Qualified = stage ∈ {qualified, assigned, rfq, quoted, sample, negotiating, won}.
- RFQ = stage ∈ {rfq, quoted, sample, negotiating, won} hoặc có báo giá.
- Opportunity = stage ∈ {quoted, sample, negotiating} hoặc đã có đơn.
- CPL = chi phí / lead; CAC = chi phí / khách có đơn xác nhận đầu tiên; ROAS = doanh thu đơn xác nhận / chi phí quảng cáo.

## Khối 2 — Vòng khép kín chiến dịch
- Detector `campaign_underperforming` (hằng ngày, chiến dịch active, đã chạy ≥ 25% thời gian): lead < 70% nhịp mục tiêu, hoặc CPL > 130% mục tiêu, hoặc chi tiêu ≥ 50% ngân sách mà 0 lead.
- Hành động (trong quyền A01): tạo nhiệm vụ tối ưu có chẩn đoán bằng số (bước phễu nào rơi), giao chức danh phụ trách kênh; ghi `a01_decisions`.
- Vượt quyền (tăng/giảm ngân sách, dừng chiến dịch trả phí, đổi đối tượng QC): tạo `approvals` loại `ads_change` cho CEO, kèm số liệu.

## Khối 3 — Kế hoạch tuần tự lập (A01, không gọi AI)
- Thứ Hai 07:30 (hoặc lần chạy đầu tuần): `kmc.plans` (org, week_start, items, rule_version). Mỗi mục: chức danh, việc, chỉ số, mục tiêu tuần, hạn, ngân sách token.
- Nguồn: mục tiêu tuần (`kmc.goals`), tồn đọng CRM (lead cần xử lý, doanh nghiệp chờ duyệt), chiến dịch đang chạy, lịch bài viết, ngân sách AI còn lại.
- Mục có thể tự làm → tạo việc/schedule như vòng tự chủ; mục cần người → thông báo đúng chức danh.

## Khối 4 — Giám sát sức khỏe
- Kiểm tra mỗi lượt engine: tick gần nhất (> 10 phút = lỗi), việc `running` quá hạn lease, `queued` quá 2 giờ, dead letter mới, tỉ lệ lỗi AI 24h > 20%, tích hợp health ≠ ok.
- Tự phục hồi có giới hạn: requeue việc kẹt tối đa 2 lần/việc; dead letter outbox thử lại 1 lần; quá giới hạn → sự kiện `needs_ceo`.
- `/api/health` mở rộng: trả trạng thái từng kiểm tra (không lộ bí mật).

## Hồ sơ năng lực Agent
`src/agents/charter.ts`: mỗi chức danh A01–A11 có nhiệm vụ, công cụ thực thi (handler/quy trình), quyền hạn, KPI (tính bằng SQL), ngân sách token/tháng, tiêu chí nghiệm thu, trạng thái (bật/tắt và lý do). Dashboard hiển thị KPI thật từng Agent.

## Backlog (thứ tự làm)

| # | Hạng mục | Ưu tiên | Tiêu chí xong |
|---|---|---|---|
| B1 | Migration 0020 + rollback, chạy thử lên/xuống/lên trên staging | P0 | Test RLS, ràng buộc |
| B2 | Gắn lead ↔ chiến dịch theo UTM; RFQ; funnel + CPL/CAC/ROAS | P0 | Test số liệu đúng công thức trên dữ liệu thử |
| B3 | Detector chiến dịch kém → nhiệm vụ tối ưu / CEO duyệt | P0 | E2E: chiến dịch thiếu lead → 1 nhiệm vụ, không trùng |
| B4 | Kế hoạch tuần tự lập | P0 | E2E: tạo đúng 1 kế hoạch/tuần, 0 lần gọi AI |
| B5 | Giám sát sức khỏe + tự phục hồi | P0 | E2E: việc kẹt được requeue, quá 2 lần → báo CEO |
| B6 | Hồ sơ năng lực + KPI từng Agent | P1 | 11 chức danh có đủ 6 mục |
| B7 | Loại tài liệu bộ nhớ doanh nghiệp | P1 | brand, chính sách bán hàng/đại lý, lịch sử chiến dịch, thử nghiệm |
| B8 | Dashboard CEO: doanh thu marketing, chiến dịch, Agent, rủi ro | P1 | Hiển thị N/A khi chưa đo |
| B9 | Nhập chi phí chiến dịch (form/CSV) | P1 | Có nguồn, có người nhập |
| B10 | Bộ test E2E 8 quy trình + bằng chứng | P0 | `docs/kmc-v2/03_TEST_EVIDENCE.md` |
| B11 | A09 soạn nháp trả lời lead; A05/A06 soạn nháp; A08 phân tích chi phí | P2 | Chỉ nháp, có duyệt |

Không làm trong V2: tự đăng mạng xã hội, tự chạy/chỉnh quảng cáo, tự liên hệ khách.
