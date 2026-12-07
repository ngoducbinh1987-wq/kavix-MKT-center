# KMC V2 — Bằng chứng kiểm thử và triển khai

Ngày: 07/12/2026. Commit kiểm thử: `4306c5d` (nhánh `dev`).
Toàn bộ test chạy trên Postgres thật (DB `kmc_test`, dựng lại từ migration 0001–0020 mỗi lần chạy). Không test nào dùng dữ liệu mẫu làm bằng chứng production; bằng chứng production lấy từ Supabase KMC (`efjtciauswcucbteyxaa`).

Kết quả: **173/173 test đạt**, `tsc` sạch, `eslint` sạch. Danh sách đầy đủ: `docs/evidence/kmc-v2-vitest-2026-12-07.txt`.

Cách chạy lại (ChatGPT/người kiểm tra):
```
npm ci
TEST_DATABASE_URL=postgres://... npx vitest run --reporter=verbose
npx vitest run tests/kmc_v2_e2e.test.ts          # riêng 8 ca E2E của V2
```

## 8 quy trình bắt buộc

| # | Quy trình | Test E2E (tên ca trong file) | Bằng chứng production |
|---|---|---|---|
| 1 | Tự lập kế hoạch marketing tuần | `kmc_v2_e2e` › E2E-1: 1 kế hoạch/tuần, việc theo chức danh, 0 lần gọi AI, chạy lại không trùng | `kmc.plans` tuần 07/12/2026 tạo lúc 08:54 bởi `agent:A01`, rule `plan-v1-2026-12-07`, 3 việc; engine lượt đó `llm_calls = 0` |
| 2 | Tìm kiếm và xác minh đại lý | `uat_workflows` › U22 (≥95% có nguồn, <2% trùng) và U01 (CEO giao → A07/A10/A01, không liên hệ khách); `kmc2_engine` › nhập 1 lần, gộp trùng, từ chối dòng thiếu URL | 27 doanh nghiệp thật có URL nguồn (Trang Vàng, Yellow Pages, JobsGO), hạng A 3 / B 23 / C 1 |
| 3 | Tạo, kiểm duyệt, xuất bản nội dung qua kênh được cấp quyền | `uat_workflows` › W03 có claim: đủ chuỗi tới duyệt, đăng WP idempotent; `publish.test`; `kavix_news` › công tắc đăng thật | Bài đăng thật: https://kavix.vn/cap-dieu-khien-chong-nhieu-cho-he-thong-bms/ (WP id 1927, 06/12 17:18 UTC, có approval). Benchmark 6 bài 07/12: QA đạt 6/6 |
| 4 | Tiếp nhận, phân loại, chuyển lead cho Sales | `kmc_v2_e2e` › E2E-2: form có utm_campaign tự gắn chiến dịch (không phân biệt hoa thường), chấm điểm ≥70, sản phẩm F120, giao Sales; UTM không khớp → không gắn | Form 483/640/641 kavix.vn → CRM (thử thành công 06/12 22:09) |
| 5 | Phát hiện chiến dịch kém hiệu quả và tạo nhiệm vụ tối ưu | `kmc_v2_e2e` › E2E-3: chi ≥50% ngân sách mà 0 lead → sự kiện → W13 chẩn đoán bằng code → việc cho Marketing + approval `ads_change` chờ CEO; không trùng trong tuần; 0 lần gọi AI; chiến dịch không bị tự đổi | Chưa có chiến dịch thật (0) → chưa có bằng chứng production. Sẽ có khi tạo chiến dịch đầu tiên |
| 6 | Kiểm soát ngân sách token | `uat_cost` › cảnh báo 80%, chặn 100%, trần chiến dịch, sang kỳ mới; giới hạn số lần gọi/việc; `kmc2_engine` › chi vượt nhịp tháng → không mở việc AI | Benchmark thật 07/12: token/bài 42.559 → 21.873 (−48,6%); chi AI tháng 12: 33.992 đ / trần 2.000.000 đ |
| 7 | Phục hồi khi Agent hoặc API lỗi | `kmc_v2_e2e` › E2E-4: lỗi 503/ECONNRESET → tự chạy lại kèm bước sau (tối đa 2 lần) → quá giới hạn báo CEO; lỗi nghiệp vụ không tự chạy lại; cron gián đoạn >60 phút được ghi nhận. `uat_core` › U08 worker chết giữa chừng → lease hết hạn → chạy lại đúng 1 lần | Lượt engine 08:54 07/12 phát hiện thật: lỗi gọi AI 25/86 trong 24h (do các lần chạy tối 06/12 trước khi sửa) → báo CEO |
| 8 | Tổng hợp báo cáo CEO từ dữ liệu thật | `uat_workflows` › W09: báo cáo từ bảng thật, thiếu → N/A; `kmc_v2_e2e` › E2E-5: doanh thu, đại lý mới có đơn khớp bảng đơn hàng; E2E-6: KPI từng Agent đo từ DB, chưa có → N/A | Báo cáo CEO 07:00 hằng ngày (W09) chạy bằng rule; Dashboard `/dashboard` |

## Chuỗi doanh thu (E2E-2) — số kiểm tra

Dữ liệu test: 1 chiến dịch Google Ads (ngân sách 3.000.000 đ), 1 lead RFQ có UTM, 1 báo giá 120.000.000 đ, 1 đơn xác nhận 96.000.000 đ với đại lý PCCC, chi tiêu 400.000 đ (có nguồn).

| Chỉ số | Kỳ vọng | Kết quả |
|---|---|---|
| Lead / đủ ĐK / RFQ / cơ hội / đơn / khách / đại lý có đơn | 1/1/1/1/1/1/1 | đạt |
| CPL = 400.000 / 1 | 400.000 đ | đạt |
| CAC = 400.000 / 1 | 400.000 đ | đạt |
| ROAS = 96.000.000 / 400.000 | 240× | đạt |
| Chiến dịch chưa có chi tiêu | CPL/CAC/ROAS = N/A | đạt |

## Triển khai

| Bước | Kết quả |
|---|---|
| Migration 0020 chạy thử lên → xuống → lên trên staging (`kmc_staging`) | Đạt (2 vòng) |
| File đảo ngược | `db/rollback/0020_down.sql` |
| RLS bảng mới `kmc.plans` | FORCE RLS + policy org_isolation; view `v_campaign_funnel` dùng `security_invoker` |
| Áp production | 07/12/2026 ~08:43 qua Supabase MCP; `kmc_meta.migrations` ghi sha256 `bfef4bfc…9dbf` |
| Supabase security advisor sau khi áp | 0 cảnh báo |
| Tick sau deploy | HTTP 200, `errors: []` |
| Lượt engine production đầu tiên sau deploy (08:54) | Lập kế hoạch tuần, phát hiện 1 vấn đề vận hành, 0 lần gọi AI |

Rollback code: `git revert 4306c5d f01fe47 7a3b242` (theo thứ tự), rồi chạy `db/rollback/0020_down.sql`.

## Chưa có bằng chứng production (lý do)

- Vòng tối ưu chiến dịch (quy trình 5): chưa có chiến dịch thật.
- CPL/CAC/ROAS thật: chưa có chi tiêu gắn chiến dịch và chưa có đơn hàng.
- A05 Sáng tạo/Video, A06 Mạng xã hội: tắt vì chưa có token kênh; không tuyên bố hoàn thành.
