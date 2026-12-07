# KMC V2 — Audit và GAP Analysis

Ngày: 07/12/2026 (08:40 ICT). Người làm: Claude (phiên Claude Code). Người kiểm tra độc lập: ChatGPT.
Nguồn: mã nguồn nhánh `dev` (commit 922c8cb), database Supabase KMC `efjtciauswcucbteyxaa` (truy vấn thật 07/12), log `kmc.llm_calls`.

Quy ước trạng thái:
- **THẬT**: chạy trên production với dữ liệu thật, có log/bằng chứng.
- **CHƯA XONG**: có một phần, thiếu phần quan trọng.
- **MÔ PHỎNG**: chỉ có dữ liệu mẫu / chế độ mock / chưa có kết nối thật. Không dùng làm bằng chứng nghiệm thu.
- **CHƯA CÓ**.

## 1. Hiện trạng dữ liệu thật (07/12/2026)

| Mục | Số thật |
|---|---|
| Chiến dịch (`kmc.campaigns`) | 0 |
| Lead | 1 (lead thử từ form web 06/12) |
| Doanh nghiệp tiềm năng | 27, đều có URL nguồn (A 3, B 23, C 1) |
| Đơn hàng / doanh thu | 0 / N/A |
| Chi phí quảng cáo đo được | Google Ads qua GA4: 0 đ (chưa có chiến dịch). Meta Ads: do đơn vị ngoài chạy, chưa chia sẻ tài khoản |
| Bài viết đã qua quy trình W03 | 6 bài gốc + 9 bài benchmark (không đăng) |
| Chi phí AI tháng 12 | 33.992 đ (trần 2.000.000 đ) |

Kết luận: phần máy (hàng đợi, phê duyệt, AI, viết bài, CRM, tìm đại lý) đã chạy thật; phần "đo ra doanh thu" chưa có dữ liệu vì chưa có chiến dịch, chưa có đơn. Hệ thống cần sẵn sàng đo ngay khi có chiến dịch/đơn đầu tiên, không được tự tạo số.

## 2. Kết nối kênh (`kmc.integrations`)

| Kênh | Trạng thái | Ghi chú |
|---|---|---|
| kavix.vn (WordPress) | THẬT | Đăng bài qua A01 (CEO cho phép 06–07/12) |
| Form web → CRM | THẬT | Form 483/640/641 |
| Search Console, GA4 | THẬT (đọc) | |
| Google Ads | THẬT (đọc qua GA4) | Chưa có chiến dịch chạy |
| Email nội bộ (Zoho SMTP) | THẬT | Chỉ gửi nội bộ, không gửi khách |
| Anthropic | THẬT | haiku (rẻ), sonnet (mạnh) |
| Meta Ads | CHƯA CÓ | Chờ đơn vị ngoài chia sẻ TK; tạm nhập CSV tuần |
| Facebook / Zalo / TikTok / YouTube | CHƯA CÓ | Chưa có token kênh → chỉ soạn nháp |
| MES BMT | CHƯA XONG | PR #4 (view chỉ đọc) chờ CEO merge |

## 3. GAP theo 10 mục đặc tả

| # | Yêu cầu V2 | Hiện trạng | Phân loại | Thiếu | Ưu tiên |
|---|---|---|---|---|---|
| 1 | Audit | Tài liệu này | THẬT | — | — |
| 2 | Bộ não điều hành (A01) | Vòng tự chủ 15 phút (`src/core/engine`): mục tiêu tháng/tuần, phát hiện sự kiện, tạo việc, A01 tự xử lỗi, báo CEO; kế hoạch theo yêu cầu CEO (W10) | THẬT một phần | **Kế hoạch marketing tuần tự lập** (không cần CEO giao); phân bổ ngân sách/việc theo tuần; phát hiện bất thường hệ thống | P0 |
| 3 | 10 năng lực chuyên môn | Có: Market (A02), SEO & Content (A03/A04), Dealer (A07), QA (A10), Kỹ thuật (A11), CRM cơ bản. Tắt: Creative/Video (A05), Social (A06), Performance (A08), Lead care (A09). Competitor & Analytics chỉ có một phần | CHƯA XONG | Hồ sơ năng lực mỗi Agent (nhiệm vụ, công cụ, quyền, KPI, ngân sách token, tiêu chí nghiệm thu); A09 soạn nháp trả lời lead; A08 nhập chi phí QC; A05/A06 chỉ soạn nháp có duyệt | P1 |
| 4 | Closed-loop | Có vòng cho bài viết (QA, bài học, đánh giá năng lực trước khi áp dụng) | CHƯA XONG | Đo chiến dịch theo KPI → **tự tạo nhiệm vụ tối ưu** khi không đạt; vượt quyền → CEO | P0 |
| 5 | Shared Business Memory | Kho tri thức có mảng, mức xác minh, phiên bản; claim đã duyệt; bài học | CHƯA XONG | Loại tài liệu: brand guideline, chính sách bán hàng/đại lý, lịch sử chiến dịch, kết quả thử nghiệm marketing, quyết định đã duyệt | P1 |
| 6 | Revenue-driven | Lead có giai đoạn tới đơn; báo giá, mẫu, đơn; dashboard có phễu | CHƯA XONG | Lead **gắn chiến dịch** (UTM); giai đoạn **RFQ**; đơn gắn chiến dịch; chi phí chiến dịch; **CPL, CAC, ROAS, tỉ lệ chuyển đổi, số đại lý có đơn** | P0 |
| 7 | Token & Cost | Rule trước AI, định tuyến model, RAG theo việc, cache, batch, hạn mức cứng, QA delta. Benchmark thật: token/bài −48,6% | THẬT | Giữ; theo dõi trên bài thật | — |
| 8 | Production reliability | Job queue + scheduler (pg_cron mỗi phút), retry có giới hạn, lease + reaper, idempotency key, audit log, dead letter, RBAC + RLS, phê duyệt, khóa API phía server | THẬT | **Health monitoring** (tick ngừng, việc kẹt, tỉ lệ lỗi AI, dead letter) + **tự phục hồi có giới hạn** + báo CEO theo ngoại lệ | P0 |
| 9 | CEO Dashboard | `/dashboard`: mục tiêu, phễu, doanh thu, chi phí AI, tự xử lý, đánh giá năng lực, benchmark, việc chờ CEO | CHƯA XONG | Doanh thu từ marketing theo chiến dịch, chiến dịch đang chạy, hiệu quả từng Agent, rủi ro + đề xuất | P1 |
| 10 | Nghiệm thu E2E 8 quy trình | 165 test phần mềm + 6 bộ đánh giá năng lực + benchmark thật | CHƯA XONG | Bộ test E2E đủ 8 quy trình V2 + file bằng chứng | P0 |

## 4. Mức trưởng thành

- **Level 3 – AI Department** (tự vận hành theo mục tiêu, phân việc, kiểm soát chất lượng, báo cáo ngoại lệ): đạt phần vận hành; thiếu kế hoạch tuần tự lập và giám sát sức khỏe.
- **Level 4 – AI Growth Engine** (đo đến doanh thu, tự tối ưu theo kết quả kinh doanh): thiếu chuỗi Campaign → Revenue và vòng tối ưu chiến dịch.

## 5. Giới hạn bên ngoài (không tự giải quyết được)

1. Không có dữ liệu chiến dịch/đơn hàng thật → CPL/CAC/ROAS hiển thị N/A đến khi có. Không điền 0 thay cho "chưa đo".
2. Meta Ads do đơn vị ngoài chạy → nhập CSV tuần có nguồn; API khi được chia sẻ tài khoản.
3. Mạng xã hội chưa có token → A05/A06 chỉ soạn nháp, người đăng.
4. Liên hệ khách, chi tiền quảng cáo, đăng ngoài kavix.vn: luôn qua CEO duyệt.

## 6. Trạng thái sau triển khai (07/12/2026, 09:10)

| # | Hạng mục | Trạng thái | Bằng chứng |
|---|---|---|---|
| 2 | Kế hoạch tuần tự lập | THẬT | `kmc.plans` tuần 07/12 (prod) |
| 3 | Hồ sơ năng lực 11 chức danh + KPI | THẬT | `src/agents/charter.ts`, `04_AGENT_CHARTER.md`, Dashboard |
| 3 | A05 Sáng tạo, A06 Mạng xã hội | CHƯA CÓ (tắt) | Chưa có token kênh |
| 3 | A08 Quảng cáo, A09 Lead | THẬT phần đo lường/CRM bằng code; phần AI tắt | |
| 4 | Vòng tối ưu chiến dịch (W13) | THẬT trong test E2E; chưa có dữ liệu production | `03_TEST_EVIDENCE.md` |
| 5 | Bộ nhớ doanh nghiệp (7 loại tài liệu mới) | THẬT (cấu trúc); nội dung brand/chính sách chưa nạp | Cần CEO/Marketing tải lên |
| 6 | Chuỗi Campaign → Revenue, CPL/CAC/ROAS | THẬT (cấu trúc + test); số liệu production N/A | 0 chiến dịch, 0 đơn |
| 8 | Giám sát sức khỏe + tự phục hồi | THẬT | Lượt 08:54 phát hiện lỗi AI 24h > 20% |
| 9 | Dashboard CEO mobile-first | THẬT | `/dashboard` |
| 10 | E2E 8 quy trình | 173/173 test | `03_TEST_EVIDENCE.md` |

Đánh giá mức: **Level 3 – AI Department: đạt.** **Level 4 – AI Growth Engine: đủ năng lực lõi (đo đến doanh thu, tự tối ưu theo KPI) nhưng chưa chứng minh trên dữ liệu thật** vì chưa có chiến dịch và đơn hàng.
