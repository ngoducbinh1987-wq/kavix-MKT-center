# IMPLEMENTATION PLAN — KAVIX AI Marketing Center

Theo đặc tả v1.0 (06/12/2026). Ưu tiên P0 → P1 → P2. Trạng thái chi tiết: `TASK_MAPPING.md`.

## Giai đoạn 1 — Nền tảng (T01–T10): đã xong trên staging DB, chờ hosting
- Khảo sát (chỉ đọc), ADR, repo + CI, schema + RLS, xác thực 6 vai trò, kho kiến thức + claim registry, hàng đợi + DAG + lease + DLQ, AI gateway fail-closed, approval theo hash + kill switch, dashboard mobile-first 8 nhóm màn hình.
- Cổng nghiệm thu: CI xanh ✔ (cục bộ), RLS ✔ (cục bộ + Supabase), DAG mẫu ✔, approval hash ✔, budget cap ✔, kill switch ✔.

## Giai đoạn 2 — Agent lõi (T11–T19): đã xong ở chế độ luật; AI thật chờ key
- A01, A02, A03, A04, A07, A10 + W02, W03, W09 (+ W01, W10).
- Cổng: U01–U06, U12, U22 (cơ chế) ✔.

## Giai đoạn 3 — Kết nối & chuyển đổi (T20–T26): một phần
- Xong: adapter WordPress (staging-only), webhook form → CRM → Sales, nhập CSV GSC/GA4.
- Chờ: site staging, duyệt cài plugin, quyền GSC/GA4; A05/A06/A09 (P1).

## Giai đoạn 4 — Ads & nghiệm thu (T27–T31): một phần
- Xong: observability cơ bản, backup/restore, tài liệu bàn giao.
- Chưa: A08 (P2), attribution nâng cao, UAT trên staging online, bàn giao cho người deploy độc lập.

## Thứ tự tiếp theo đề xuất (sau khi có quyền)
1. Hosting + deploy staging (B03) → UAT lại U01–U22 online.
2. Duyệt cài plugin webhook trên staging kavix.vn (B06) → lead thật vào CRM.
3. Kỹ thuật nhập claim PH60/F120 theo biên bản (B01) → bật W03 theo lịch.
4. CEO duyệt ngân sách AI + key (B04) → bật AI cho A03/A04/A10.
5. Sales cung cấp danh sách nguồn đại lý (B10) → chạy W02 hằng ngày, nghiệm thu U22 thật.
6. P1: A09 (phản hồi nháp), A05/A06 (manual pack) → P2: A08 read-only.
