# KAVIX AI MARKETING CENTER
**ĐẶC TẢ TRIỂN KHAI / HANDOFF CHO CLAUDE CODE**  
Phiên bản 1.0 — 06/12/2026 — Đề xuất để CEO duyệt

## Lệnh giao việc cho Claude
Bạn là kiến trúc sư phần mềm và kỹ sư triển khai chính. Hãy xây dựng KAVIX AI MARKETING CENTER theo đặc tả này. Mục tiêu: tạo cơ hội bán hàng và mở rộng phân phối Kavix, không chỉ sinh nội dung.

1. Đọc repo và kiểm kê hạ tầng hiện có trước; lập `IMPLEMENTATION_PLAN.md`, `ADR.md` và bảng mapping task T01–T32. Không thay đổi production trong bước khảo sát.
2. Triển khai theo ưu tiên P0 → P1 → P2, bắt đầu bằng staging, migrations, auth, knowledge base, orchestrator, approval và dashboard. Mỗi task có test và evidence; không coi mock là tích hợp thật.
3. Dùng các bảng dưới làm acceptance criteria. Khi thiếu API/quyền, triển khai adapter interface + mock có nhãn + manual fallback; ghi `BLOCKERS.md`. Không bịa token, tài khoản, doanh số hay API.
4. Giữ nguyên dữ liệu và website hiện hữu. Không publish, gửi khách hàng, chạy ads, thay giá, xóa dữ liệu hay deploy production nếu chưa được người có quyền duyệt rõ ràng.
5. Bàn giao source code, migration, README, .env.example (không secret), test report, runbook và rollback; báo cáo phần đã chạy thật, phần mock, phần blocked. Không tuyên bố hoàn thành chỉ vì UI hiển thị.
6. Tự lựa chọn các chi tiết kỹ thuật nhỏ hợp lý; các quyết định ảnh hưởng ngân sách, thương hiệu, dữ liệu cá nhân và hành động đối ngoại phải được xác nhận. Nếu chưa xác nhận, mặc định fail closed.

## Kiến trúc kỹ thuật đề xuất
- UI: Next.js/TypeScript mobile-first, API server kiểm tra quyền; Vercel hoặc hosting tương đương cho web. Worker dài hạn chạy trên máy chủ/container riêng, không dùng request web làm hàng đợi bền vững.
- Storage: PostgreSQL/Supabase (Auth, RLS, private storage); tách dev/staging/prod. Không dùng chung database sản xuất BMT nếu chưa có thiết kế phân quyền và chấp thuận.
- Orchestrator: scheduler theo `Asia/Ho_Chi_Minh`, queue bền vững (Postgres job queue hoặc dịch vụ tương đương), task DAG; mỗi Agent là prompt + schema + tool allowlist + model policy. Không cần 10 process luôn chạy. n8n là tùy chọn cho tích hợp, không làm nguồn chân lý của trạng thái nhiệm vụ.
- Model: abstraction `generateStructured(agentConfig, input, context)`; Anthropic/OpenAI có thể cấu hình theo giá, chất lượng và quyền thật. Claude là công cụ triển khai, không bắt buộc là model duy nhất khi vận hành. Không hard-code model ID chưa kiểm tra.
- Retrieval: chỉ lấy phiên bản knowledge được duyệt; metadata org, SKU, loại tài liệu, ngày hiệu lực; tìm kiếm toàn văn hoặc vector tùy đánh giá. Claim kỹ thuật phải tham chiếu ID trong claim registry, không lấy claim từ đối thủ làm dữ kiện Kavix.
- Observability: job/run trace, token/cost, latency, retry, external IDs, audit, last sync, source coverage. Secret ở môi trường server/vault, không nằm trong browser, prompt, log hoặc Git.
- Tách quyền: CEO, Admin, Marketing, Sales, Technical, Viewer; tất cả quyền ghi được kiểm tra phía server. Agent không phải người phê duyệt. Dữ liệu khách hàng được tối thiểu hóa, có quy tắc lưu/xóa theo chính sách được duyệt và pháp luật áp dụng.

### Sơ đồ luồng
```text
CEO / Sales / Scheduler / Webhook
          ↓
API (Auth / RLS / RBAC / validation)
          ↓
Director planner → Task DAG → Durable Queue → Worker
          ↓                            ↓
   Knowledge / CRM / DB          Agent gateway + approved tools
          ↓                            ↓
   Artifacts / evidence ←──── structured results
          ↓
 QA gate → Human approval (hash + scope) → Outbox adapter
          ↓                                  ↓
 Dashboard / reports                 WP / social / ads / CRM
          ↑                                  ↓
 Metrics / logs / lead events ← external ID + reconcile
```

### Hợp đồng dữ liệu và điều phối
- Task status: `queued → running → succeeded | needs_review | failed | blocked | cancelled`; `needs_review` có thể chuyển `queued` sau duyệt/chỉnh sửa. Trạng thái approval và publication tách riêng. Mọi chuyển trạng thái do backend kiểm tra.
- Task input bắt buộc: `org_id`, `task_id`, `agent_id`, `objective`, `input_refs`, `constraints`, `acceptance_criteria`, `deadline`, `max_cost`, `idempotency_key`. Kế hoạch gồm dependencies, owner và deadline; không cho DAG vòng lặp.
- Output chuẩn (JSON Schema): `status`, `summary`, `artifacts[]`, `evidence[]`, `claim_ids[]`, `warnings[]`, `missing_inputs[]`, `proposed_actions[]`. Evidence gồm source ref/URL, captured_at, fact, confidence; mọi số liệu ghi nguồn và khoảng thời gian. Không để model tự khai số token/cost, lấy từ API/ledger.
- Tool action envelope: `action_type`, `target_id`, `artifact_hash`, `scope`, `idempotency_key`, `approval_id` (nếu bắt buộc). Server xác thực quyền, quota, consent, approval, hash, thời hạn và kill switch trước khi gọi.
- Publication status: `draft → qa_pass → approved → scheduled → publishing → published | failed | cancelled | unknown`; trạng thái unknown phải reconcile trước retry. Chỉ `published` có external ID hoặc bằng chứng xác nhận. Thay đổi nội dung tạo version/hash mới và làm mất hiệu lực approval cũ.
- Job lease + heartbeat, exponential backoff/jitter, mặc định tối đa 3 lần thử (có thể cấu hình); tối đa 2 vòng sửa QA tự động rồi chờ người; side effect dùng idempotency + outbox + reconcile. Không hứa exactly-once với API ngoài nếu API không hỗ trợ.
- Budget: giới hạn ngày/tháng và từng task, giữ chỗ chi phí nguyên tử trước job trả phí, đối soát actual; nếu thiếu cap hoặc trạng thái chi phí không rõ thì chặn gọi tiếp. Ads write mặc định disabled; giới hạn ở cả ứng dụng và nền tảng quảng cáo nếu hỗ trợ.
- Bảo mật: validate webhook signature, rate limit, CSRF khi phù hợp, sanitization HTML, chống SSRF khi fetch URL, chống prompt injection (nội dung web là dữ liệu không tin cậy), secrets scan, test RLS, sao lưu/restore và audit log bất biến theo quyền.

### API nội bộ tham khảo (Claude chốt theo repo)
| Endpoint | Mục đích | Quyền |
|---|---|---|
| POST /api/tasks | Giao việc, tạo DAG | CEO/Marketing được cấp quyền |
| GET /api/tasks/:id | Trace, artifacts, trạng thái | Theo tenant/role |
| POST /api/tasks/:id/cancel | Hủy job | CEO/Admin hoặc owner được phép |
| POST /api/approvals/:id/decide | Duyệt hoặc từ chối chính xác hash | Người có quyền duyệt |
| POST /api/webhooks/:provider | Tiếp nhận sự kiện đã ký | Provider signature |
| GET /api/metrics | KPI, nguồn, coverage, last sync | Theo role |
| POST /api/integrations/:provider/test | Kiểm tra quyền kết nối | Admin |
| POST /api/control/kill-switch | Dừng hành động đối ngoại | CEO/Admin |
| POST /api/leads/:id/stage | Sales cập nhật pipeline | Sales được giao |
Không cho client gọi trực tiếp endpoint thực thi tool với service role. Tất cả mutation kiểm tra authorization, validation và audit.

### Màn hình webapp cần xây
1. Tổng quan CEO: lead, RFQ, đại lý có đơn, doanh thu/lợi nhuận đã xác nhận, CPL, chi phí, trạng thái Agent, cảnh báo, dữ liệu thiếu; bộ lọc thời gian/kênh/tỉnh.
2. AI Team & Tasks: 10 Agent, giao việc, queue, dependencies, trạng thái, cost/run, lỗi, cancel/retry có quyền.
3. Dealer CRM: danh sách công ty và nguồn, score, dedupe review, gán Sales, lead pipeline, lịch sử và next action.
4. Content Studio: keyword map, content brief, nháp, claim/evidence, asset, preview, lịch đăng, phiên bản.
5. Approval Inbox: diff, QA, target, preview, ngân sách, phạm vi, approve/reject; từ chối có lý do.
6. Campaigns & Analytics: campaign, UTM, KPI, funnel, chi phí, attribution, báo cáo, export CSV.
7. Knowledge Base: SKU/claim, catalogue, guideline, asset, phiên bản và người duyệt.
8. Settings & Audit: quyền, integration health, budget, model config, kill switch, DLQ/replay, logs.
Ưu tiên mobile-first: 360px, không tràn ngang màn hình chính; bảng có chế độ cuộn riêng; không hiển thị credential.

### Chấm điểm đại lý và lead (quy tắc v1 để CEO/Sales duyệt)
- Prospect fit 0–100: ngành hàng phù hợp 0–30, khu vực mục tiêu 0–25, bằng chứng kinh doanh vật tư/PCCC/M&E 0–25, khả năng xác minh thông tin doanh nghiệp 0–20. Mỗi điểm có lý do và evidence. Không dùng dữ liệu nhạy cảm hay đặc điểm cá nhân.
- 75–100 ưu tiên A; 50–74 B; dưới 50 C; dữ liệu thiếu đánh dấu cần xác minh, không bù bằng suy đoán. Đây là điểm phù hợp, không phải xác suất mua.
- Lead stages: `new → qualifying → qualified → assigned → quoted → won/lost`; `opted_out` chặn tiếp cận. Prospect tìm được không phải lead có nhu cầu. Sales xác nhận lead đủ điều kiện, RFQ và đơn hàng.
- Quy tắc chuyển Sales: tỉnh/ngành phụ trách → round robin trong nhóm → fallback trưởng Sales; log lý do; nhắc quá SLA. Không tự báo giá hay tự chốt đơn.

### Báo cáo CEO mẫu (không dùng số giả)
- Dữ liệu tính đến giờ/ngày nào; nguồn nào đã đồng bộ, nguồn nào thiếu.
- 5 chỉ tiêu: lead đủ điều kiện, RFQ, đại lý có đơn, doanh thu xác nhận, tổng chi phí.
- 3 cơ hội, 3 rủi ro, danh sách phê duyệt, nhiệm vụ quá hạn, đề xuất cho ngày tới.
- Mỗi mục có người chịu trách nhiệm, hạn xử lý và link dữ liệu gốc. Báo cáo thiếu số thì N/A, không mặc định bằng 0.

### Lịch và nội dung khởi điểm
- 07:00 báo cáo CEO; 08:00 tìm đại lý theo quota; tuần 2 lần SEO brief; tuần 1 lần nghiên cứu thị trường. Lịch và quota cấu hình được, không phải chạy model liên tục.
- Chủ đề: kiến thức lựa chọn cáp, kiểm tra chất lượng thật, sản phẩm PH60 theo hồ sơ từng SKU, năng lực nhà máy có chứng cứ, chính sách đại lý đã duyệt.
- Ưu tiên landing page chuyển đổi (yêu cầu báo giá/đăng ký đại lý), SEO và Sales handoff trước khi tăng số lượng post hoặc ads. Chỉ tăng volume khi lead quality và attribution được xác minh.
- Không đưa tuyên bố pháp lý/chứng chỉ/kết quả thử nghiệm chưa được kiểm tra; không dùng nội dung giống nhau hàng loạt; không đăng nhập giả lập hoặc né chính sách nền tảng.

## Các bảng đặc tả
Các bảng sau đồng bộ với workbook Excel đi kèm. ID là khóa tham chiếu xuyên suốt.

### 01 Dinh huong

| Hạng mục | Đặc tả | Tiêu chí / quyết định |
| --- | --- | --- |
| Mục tiêu kinh doanh | Phủ thị trường cáp Kavix tại Việt Nam; xây dựng kênh phân phối và tạo yêu cầu báo giá cho Sales. | Đo lead đủ điều kiện, báo giá, đại lý có đơn, doanh thu và lợi nhuận gộp. |
| Định vị | Kavix là thương hiệu cáp có giá cạnh tranh; ưu tiên cáp chống cháy PH60 và nhóm sản phẩm được duyệt. | Không tự suy diễn tiêu chuẩn, xuất xứ, chứng chỉ, khả năng chống cháy hay so sánh đối thủ. |
| Khách hàng | Đại lý vật tư điện/PCCC, nhà phân phối tỉnh, nhà thầu PCCC/M&E, đội thi công, tư vấn thiết kế. | Ưu tiên hai nhóm đầu; phân bổ nguồn lực gợi ý 40% đại lý, 35% nhà thầu, 15% thi công, 10% tư vấn. |
| Kênh ưu tiên MVP | Website Kavix.vn, Google Search/SEO, tìm kiếm đại lý, form báo giá, CRM, email nội bộ. | Facebook/Zalo/TikTok/YouTube và Ads mở sau khi dữ liệu, quyền API, tracking đã xác minh. |
| Mô hình tổ chức | 1 giám đốc Marketing AI + 9 Agent chuyên môn, 1 cơ sở dữ liệu chung, 1 hàng đợi nhiệm vụ. | Agent là vai trò logic, không cần 10 máy chủ hoặc 10 thuê bao riêng. |
| Người chịu trách nhiệm | CEO duyệt chiến lược, ngân sách, chính sách; Sales xác nhận lead, báo giá và đơn hàng; kỹ thuật duyệt claim. | Không AI nào tự cam kết giá, chiết khấu, chứng nhận hoặc doanh số. |
| Phạm vi triển khai | Xây một webapp mobile-first, ngôn ngữ Việt, tích hợp hệ thống thật qua API hợp lệ. | Không thay thế website hiện tại hoặc CRM/MES khi chưa được cho phép. |
| Nguyên tắc chi phí | Dùng model rẻ cho phân loại/trích xuất; model mạnh cho chiến lược/kiểm định; cache, giới hạn token và job. | Ngân sách AI 4–8 triệu/tháng là giả định; quảng cáo 15–30 triệu/tháng chỉ là đề xuất, mặc định chưa được duyệt. |
| Mốc nghiệm thu | P0: nền tảng + 6 Agent lõi (gồm QA) + 3 workflow; P1: social/CRM/creative; P2: ads và tối ưu. | Không bật tự động đăng/gửi/quảng cáo trước khi qua UAT và CEO cấp quyền. |
| Hạ tầng đề xuất | Next.js + TypeScript; Supabase/PostgreSQL; worker/queue + scheduler; adapter AI có thể dùng Anthropic/OpenAI; GitHub + Vercel. | Chọn nhà cung cấp thực tế sau khi kiểm tra repo/API; không khóa vào SDK chưa xác minh. |

### 02 Agents

| ID | Agent / vai trò | Ưu tiên | Nhiệm vụ chi tiết | Đầu vào | Đầu ra bắt buộc | Lịch / trigger | Quyền & giới hạn | KPI / nghiệm thu |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A01 | Marketing Director | P0 | Lập chiến lược theo tháng/tuần; tạo campaign và giao task; theo dõi SLA; tổng hợp báo cáo CEO; điều chỉnh kế hoạch theo hiệu quả. | Mục tiêu, ngân sách duyệt, dashboard, kết quả A02–A10. | campaign brief, task DAG, báo cáo có nguồn, đề xuất quyết định và chi phí. | 07:00 hàng ngày; thứ Hai; CEO giao việc. | Tạo task nội bộ; không tự duyệt, không tự tăng chi phí; chỉ điều phối công cụ cho phép. | 100% task có owner, deadline, output; báo cáo có số liệu thật hoặc ghi thiếu. |
| A02 | Market Research | P0 | Nghiên cứu nhu cầu theo tỉnh/ngành; theo dõi đối thủ, sản phẩm, kênh, giá công khai; phân cụm nhu cầu và từ khóa; phát hiện cơ hội. | Nguồn web được phép, danh mục sản phẩm duyệt, CRM/GA4 read-only. | market brief, evidence URLs, ngày thu thập, mức tin cậy, cơ hội theo tỉnh. | Hàng tuần; yêu cầu từ A01/A07. | Chỉ thu thập hợp lệ; không suy đoán giá/claim; không truy cập trái phép hoặc vượt rate limit. | Bản nghiên cứu có nguồn cho mọi nhận định thực chứng; dữ liệu cũ đánh dấu. |
| A03 | SEO Specialist | P0 | Audit index, lỗi 404, canonical, sitemap, internal link; cluster keyword theo ý định mua; content brief; kiểm tra trùng lặp và đề xuất sửa trang. | Kavix.vn, Search Console, GA4, A02, product master. | SEO audit, keyword map, brief, draft metadata, backlog kỹ thuật. | Hàng tuần; phát hiện lỗi; trước xuất bản. | Đọc website và analytics; tạo nháp; không sửa live, redirect/xóa trang nếu chưa duyệt. | Mỗi brief có keyword, intent, CTA, URL đích; không tạo cannibalization rõ ràng. |
| A04 | Content Specialist | P0 | Viết landing page, bài SEO, bài bán hàng, email mẫu, kịch bản video; chuyển thể nội dung theo kênh; gắn CTA theo nhóm khách. | Brief A03/A01, tài liệu kỹ thuật đã duyệt, guideline giọng thương hiệu. | Content draft, metadata, CTA, claim_source_ids, phiên bản. | Theo task; lịch biên tập. | Chỉ dùng claim đã duyệt; thông số thiếu thì trả blocked; không tự xuất bản. | 100% claim kỹ thuật có nguồn nội bộ duyệt; bản nháp đạt checklist A10. |
| A05 | Creative Producer | P1 | Tạo brief hình/video; biên tập ảnh/video nhà máy thật; thiết kế banner, brochure, thumbnail theo nhận diện; xuất biến thể kênh. | Asset được cấp quyền, logo, màu, content brief, catalogue. | Asset manifest, file/URL, alt text, tỷ lệ, quyền sử dụng, phiên bản. | Theo task; lịch chiến dịch. | Không tạo chứng nhận giả, hình nhà máy AI giả làm thật; không tự đăng. | Asset đúng brand, có quyền sử dụng; kiểm tra chính tả và kích thước. |
| A06 | Social Publisher | P1 | Lên lịch Facebook/Zalo/TikTok/YouTube; tạo caption từ nội dung đã duyệt; xử lý đăng theo khả năng API; theo dõi tương tác và chuyển inbox. | Content/asset đã duyệt, lịch kênh, token được cấp quyền. | Lịch bài, publication ID, URL, trạng thái, lỗi, số liệu. | Mỗi 15 phút kiểm tra lịch; sync số liệu ngày. | Chỉ post sau approval gắn đúng hash; không spam, không dùng giả lập tài khoản; nếu API không hỗ trợ thì xuất manual pack. | Không đăng trùng; 100% lần đăng có ID/URL hoặc lý do thất bại. |
| A07 | Dealer Development | P0 | Tìm đại lý/NPP/nhà thầu theo địa phương; xác minh nguồn công khai; chuẩn hóa, dedupe, chấm điểm phù hợp; tạo danh sách ưu tiên và kịch bản tiếp cận. | Nguồn doanh nghiệp công khai hợp lệ, khu vực mục tiêu, CRM, danh mục. | Company prospect, source URL, verified_at, score, reason, owner đề xuất. | Hàng ngày theo quota và chiến dịch. | Chỉ lập hồ sơ doanh nghiệp hợp lệ; không mua danh sách cá nhân, không gửi cold spam; Sales duyệt tiếp cận. | >=95% hồ sơ mẫu có nguồn và thông tin hợp lệ; trùng <2% sau dedupe (mục tiêu UAT). |
| A08 | Ads Optimizer | P2 | Phân tích keyword, audience, creative, CPL/CPA; tạo đề xuất chiến dịch và ngân sách; phát hiện chi phí bất thường. | Google/Meta Ads dữ liệu thật, conversion events, campaign brief, budget caps. | Draft campaign, budget proposal, anomaly alert, daily spend report. | Hàng ngày; cảnh báo theo ngưỡng duyệt. | Mặc định read-only; chạy/sửa ads phải có duyệt và hard cap; không tự tăng ngân sách. | Không chi vượt hạn mức hệ thống cho phép; mọi thay đổi truy vết được. |
| A09 | CRM & Lead Care | P1 | Nhận form/inbox hợp lệ; phân loại nhu cầu, chấm lead, chống trùng; chuyển Sales; nhắc SLA; soạn phản hồi và theo dõi trạng thái. | Form, inbox được kết nối, company prospect, consent, Sales feedback. | Lead record, assignment, SLA reminder, draft reply, pipeline events. | Theo webhook; nhắc theo SLA; tổng hợp ngày. | Không tự cam kết giá/tiến độ; chỉ gửi phản hồi được cấp quyền, tôn trọng opt-out; dữ liệu nhạy cảm không đưa vào prompt. | 100% lead hợp lệ có owner; lỗi webhook retry không tạo lead trùng. |
| A10 | Analyst & QA | P0 | Kiểm tra claim, dữ liệu, nội dung, nguồn và brand; xác định KPI/attribution; đối soát chi phí, lead, doanh thu; phát hiện lỗi và yêu cầu làm lại. | Tất cả artifact, claim registry, CRM, analytics, chi phí API. | QA result pass/fail, lỗi cụ thể, báo cáo KPI có nguồn và coverage. | Trước phê duyệt; 06:30 hàng ngày; hàng tuần. | Không tự phê duyệt thay CEO; kiểm tra theo rule + AI; không sửa số liệu nguồn. | 100% nội dung xuất bản có QA pass; thiếu dữ liệu ghi N/A, không bịa số. |

### 03 Workflows

| ID | Quy trình | Trigger / lịch ICT | Chuỗi Agent / hệ thống | Kết quả / lưu DB | Cổng kiểm soát | Lỗi & phục hồi |
| --- | --- | --- | --- | --- | --- | --- |
| W01 | Nghiên cứu thị trường | Thứ Hai 06:00 hoặc CEO yêu cầu | A01 → A02 → A10 → A01 | market_reports, evidence, task proposals | Nguồn công khai, timestamp, tránh claim vô căn cứ. | Retry nguồn tạm lỗi; báo coverage thiếu; không tự bổ sung số liệu. |
| W02 | Tìm và phân loại đại lý | 08:00 ngày làm việc; quota cấu hình | A01 → A07 → dedupe → A10 → Sales | companies, prospects, evidence, score, assignment | Chỉ dữ liệu hợp lệ; kiểm tra nguồn; Sales duyệt liên hệ. | Dedupe domain/mã DN/điện thoại DN; đưa trường hợp mơ hồ vào review. |
| W03 | SEO đến bài nháp | Thứ Hai/Thứ Năm 09:00 | A02 → A03 → A04 → A10 → A01 | brief, content version, QA, approval request | Claim registry + URL mapping; kỹ thuật duyệt claim mới. | QA fail trả về A04; tối đa 2 vòng tự sửa rồi blocked. |
| W04 | Xuất bản website | Khi approval hợp lệ + đến lịch | A06 hoặc WP adapter → verify permalink → A10 | publication event, WP ID, URL, checksum | Draft mặc định; publish phải duyệt chính xác version/hash. | Timeout: tra cứu external ID trước retry; không tạo bài trùng. |
| W05 | Nội dung đa kênh | Khi bài gốc được duyệt | A04 → A05 → A10 → người duyệt → A06 | content variants, asset manifest, schedule | Từng kênh đúng kích thước và quyền; duyệt theo phiên bản. | API thiếu quyền → manual export; ghi lỗi; không báo đăng thành công giả. |
| W06 | Lead inbound → Sales | Webhook form/inbox hợp lệ | verify signature → A09 → dedupe → assign → notify Sales | lead, consent, event, owner, SLA timer | Không chia sẻ ra ngoài; không tự báo giá; kiểm tra opt-out. | Idempotency theo external event ID; retry 3 lần; dead letter nếu lỗi. |
| W07 | Chăm sóc lead | Khi lead quá SLA hoặc Sales yêu cầu | A09 → draft/notification → Sales | follow-up draft, next_action, SLA events | Chỉ gửi ngoài khi có consent/căn cứ phù hợp, kênh và nội dung được duyệt. | Dừng nếu opt-out/closed; báo Sales khi kênh lỗi. |
| W08 | Quảng cáo có kiểm soát | Theo campaign đã duyệt | A08 → A10 → CEO duyệt → ads adapter → monitor | campaign draft, approval, spend, conversion | Mặc định read-only; hard cap, kill switch, không tự tăng budget. | Dừng job khi spend/API không rõ; báo CEO, đối soát trạng thái nền tảng. |
| W09 | Báo cáo CEO | 07:00 hàng ngày, 17:00 thứ Sáu | sync data → A10 → A01 → dashboard/email nội bộ | daily_report, source metrics, actions, alerts | Phân biệt số thật, ước tính, dữ liệu thiếu; không báo cáo lead giả. | Nếu sync lỗi, hiển thị last sync và dữ liệu chưa cập nhật. |
| W10 | CEO giao việc tự do | Nhập lệnh trong webapp | A01 lập DAG → Agent theo quyền → A10 → approval nếu cần | task, subtasks, artifacts, run trace, cost | Không thực thi tool ngoài allowlist; prompt injection từ web không được làm lệnh. | Timeout/retry theo task; CEO cancel; không loop vô hạn. |
| W11 | Cảnh báo hiệu quả | Mỗi ngày; ngưỡng cài đặt | A10 đọc KPI/spend → A08/A01 → CEO | alert, severity, evidence, recommended action | Cảnh báo cần dữ liệu đủ; đề xuất không đồng nghĩa thay đổi live. | Gộp cảnh báo cùng nguyên nhân, cooldown; tránh gửi trùng. |

### 04 Du lieu

| Bảng / entity | Trường tối thiểu (logic) | Ràng buộc | Nguồn / quyền |
| --- | --- | --- | --- |
| organizations / users / roles | org_id, user_id, role, status, created_at | RLS theo org_id, quyền tối thiểu; tenant Kavix mặc định. | Admin quản trị; không lộ user ngoài tenant. |
| agent_configs | agent_id, role, prompt_version, model, tools, max_tokens, enabled, daily_cap | Version bất biến cho mỗi run; cấu hình không chứa secret. | Admin chỉnh, CEO duyệt quyền/chi phí. |
| campaigns | id, objective, segment, region, channel, budget, status, owner, start/end | Budget mặc định 0 cho hoạt động trả phí nếu chưa duyệt. | Director tạo draft; CEO duyệt. |
| tasks / task_dependencies | id, parent_id, agent_id, campaign_id, priority, status, due_at, input_json, output_ref, idempotency_key | Unique idempotency_key theo org; DAG không cycle; trạng thái chuẩn. | Director/worker ghi; người dùng đọc theo quyền. |
| agent_runs | id, task_id, attempt, model, prompt_version, input_hash, status, tokens, cost, error_code, started/ended_at | Không lưu secret; redact PII; log tối thiểu; timeout. | Worker ghi; admin đọc. |
| evidence_sources | id, url_or_doc_ref, source_type, captured_at, excerpt, confidence, hash | Gắn nguồn cho từng dữ kiện; tách thông tin thực khỏi suy luận. | Agent nghiên cứu ghi; QA kiểm tra. |
| products / claims | product_id, sku, specs, standard, status, approved_claim, evidence_ref, reviewer, approved_at, version | Chỉ claim approved và đúng SKU/version được dùng; không mặc định tất cả sản phẩm PH60. | Kỹ thuật nhập/duyệt; AI đọc. |
| brand_guidelines / assets | id, version, type, path, usage_rights, approved, tags, hash | Bucket private; signed URL; tài liệu hết hạn không dùng. | Marketing/admin quản lý. |
| companies / prospects | id, legal_name, business_domain, province, category, source_ref, verified_at, fit_score, reason, owner | Dedupe theo mã DN/domain/điện thoại doanh nghiệp; mơ hồ review; không suy diễn cá nhân. | Dealer ghi, Sales xác minh. |
| leads / lead_events | id, company_id, contact_ref, need, product_interest, stage, source, utm, consent_state, sales_owner, next_action, timestamp | Stage có lịch sử; opt-out chặn gửi; PII tối thiểu và hạn chế truy cập. | Form/inbox + Sales; CRM ghi. |
| content_items / versions | id, campaign_id, channel, keyword, title, body, asset_refs, claim_ids, version, hash, status | Mỗi chỉnh sửa tạo version/hash mới, hủy approval cũ. | Content/Creative ghi; QA và người duyệt đọc. |
| qa_checks | id, artifact_ref, hash, rule_version, verdict, findings, reviewed_at | Verdict fail chặn publish; không sửa log cũ. | A10 ghi. |
| approvals | id, action_type, target_id, artifact_hash, requested_by, approver_id, decision, scope, expires_at | Không tự duyệt; một lần hoặc phạm vi rõ; hết hạn thì chặn. | CEO/kỹ thuật/người được ủy quyền. |
| publications / delivery_events | id, channel, version_id, external_id, scheduled_at, status, url, error, idempotency_key | Unique channel+key; tra trạng thái bên ngoài trước retry. | Adapter ghi. |
| metrics_daily | date, channel, campaign_id, metric_name, value, source_ref, synced_at, coverage | Null nếu không đo; không thay bằng 0; unique theo dimensions. | Analytics/CRM/ad adapter. |
| orders / revenue_links | order_id, lead_id, actual_revenue, gross_profit, status, confirmed_by, attribution_method | Chỉ Sales/kế toán xác nhận, không tự suy đoán doanh thu. | CRM/ERP read-only hoặc Sales xác nhận. |
| budgets / audit_logs | scope, currency, limit, spent, reserved; actor, action, target, timestamp, result | Atomic reservation cho job trả phí; log append-only; kill switch. | Server worker ghi, CEO/admin xem. |
| integrations / outbox / dead_letters | provider, scope, health, last_sync, secret_ref; event_id, attempts, next_retry, reason | Secret ở vault/env; verify webhook; unique event; DLQ có replay thủ công. | Backend only. |

### 05 Tich hop

| Kết nối | Giai đoạn | Dữ liệu / thao tác | Điều kiện trước triển khai | Mặc định nếu chưa có quyền | Nghiệm thu |
| --- | --- | --- | --- | --- | --- |
| AI API (Anthropic/OpenAI) | P0 | Structured output, tool calls, token/cost log, fallback cấu hình. | API key qua secret manager, model được xác minh, budget cap. | Mock rõ nhãn; không gọi model thật nếu chưa có key. | JSON hợp schema, cost log và stop khi cap. |
| Supabase / PostgreSQL | P0 | Auth, RLS, DB migrations, storage private, worker state. | Project dev/staging tách production; service role server-only. | Local/dev database; không đụng MES BMT. | RLS test, backup/restore, migration rollback plan. |
| WordPress Kavix.vn | P0 | Đọc danh mục/trang; tạo draft; publish sau duyệt; lưu WP ID. | Xác minh website và REST API, tài khoản quyền tối thiểu, staging. | Export HTML/Markdown draft và metadata. | Tạo draft staging, không ghi live khi chưa duyệt. |
| Google Search Console | P0 | Query, page, clicks, impressions, CTR, position. | OAuth/property access, kiểm tra quota và phạm vi. | Import CSV có nguồn/ngày. | Đối soát mẫu với nguồn; hiển thị last sync. |
| GA4 | P0 | Traffic, events, conversion, UTM attribution. | Property ID, quyền read, thiết lập event form_submit/RFQ. | Import CSV; đánh dấu missing. | Đối soát số liệu theo date/timezone. |
| CRM Sales Kavix | P0/P1 | Lead, owner, stage, quote, order, confirmed revenue. | Xác định CRM đang dùng; mapping; đồng ý quyền ghi. | CRM nội bộ tối thiểu + CSV export/import. | Inbound lead đến Sales, Sales đổi stage và ghi nhận đơn. |
| Website form / webhook | P0 | RFQ, dealer application, inbound leads. | Form có thông báo xử lý dữ liệu; webhook signed; chống spam. | Form staging + test events. | Replay cùng event không tạo trùng. |
| Email nội bộ | P0 | Daily digest, cảnh báo, nhắc lead cho Sales. | Danh sách người nhận, provider, quyền gửi, test mode. | Dashboard nội bộ, export báo cáo. | Gửi test cho người được duyệt; không gửi khách ngoài. |
| Facebook / Instagram | P1 | Page post, insights, inbox nếu quyền cho phép. | Business/page ownership, app review, scopes, token. | Manual pack nội dung/ảnh; không giả lập login. | Post test được duyệt; external ID, token expiry alert. |
| Zalo OA | P1 | Nội dung, hội thoại/nhắn tin trong phạm vi chính sách. | OA chính chủ, quyền API, template/consent nếu cần. | Manual pack và chuyển Sales. | Test theo scope thực tế; opt-out được tôn trọng. |
| TikTok / YouTube | P1 | Video metadata, upload/schedule và analytics nếu API hỗ trợ. | Tài khoản chính chủ, scope/upload quota, app review. | Export video + caption + lịch đăng. | Xác minh URL/ID thật; không báo thành công giả. |
| Google Ads / Meta Ads | P2 | Read-only spend/conversion; tạo/sửa campaign qua duyệt. | Ad account, API access, conversion tracking, budget caps, kill switch. | CSV phân tích và đề xuất; không chi tiền. | Dry-run, approval, budget enforcement, audit log. |
| Nguồn tìm kiếm doanh nghiệp | P0 | Public business sites/directories hoặc API được phép. | Kiểm tra điều khoản, robots/rate limit, dữ liệu liên hệ hợp lệ. | Nhập danh sách do Sales cung cấp + URL nguồn. | Mẫu 100 hồ sơ, nguồn và dedupe đạt UAT. |

### 06 Phan quyen

| Hành động | Agent / người đề xuất | Người có quyền quyết định | Mặc định / kiểm soát | Dấu vết bắt buộc |
| --- | --- | --- | --- | --- |
| Nghiên cứu nguồn công khai | A02/A07 | Theo policy đã duyệt | Tự động trong quota; tuân điều khoản nguồn; không thu thập dữ liệu cá nhân không cần thiết. | URL, ngày, lý do, quota. |
| Tạo task, content, asset nháp | A01/A03/A04/A05 | Không cần duyệt để tạo draft | Tự động nội bộ; QA trước hành động đối ngoại. | Task ID, version, hash, run log. |
| Claim kỹ thuật mới | A04/A10 | Kỹ thuật/QC được ủy quyền | Chặn sử dụng nếu chưa duyệt; đúng SKU và version. | Evidence, reviewer, thời gian. |
| Publish website/mạng xã hội | A06 | CEO/Marketing được ủy quyền | Duyệt từng version hoặc lô xác định rõ; hash thay đổi thì duyệt lại. | Approval ID, external ID, URL, actor. |
| Thay đổi URL, SEO kỹ thuật, xóa nội dung | A03 | CEO/admin website được ủy quyền | Chỉ đề xuất; backup/redirect plan; không xóa tự động. | Diff, backup, approval, rollback. |
| Tiếp cận đối ngoại / follow-up | A07/A09 | Sales/Marketing được ủy quyền | Chỉ khi phù hợp quy định/kênh, consent hoặc căn cứ hợp lệ; opt-out và giới hạn tần suất; không gửi hàng loạt trái phép. | Recipient scope, consent, nội dung, delivery result. |
| Phân công lead / nhắc nội bộ | A09 | Theo rule Sales đã duyệt | Tự động; giới hạn người nhận nội bộ; không tự báo giá. | Lead ID, owner, SLA, reminder. |
| Giá bán, chiết khấu, cam kết giao hàng | A01/A09 | Sales/CEO theo thẩm quyền | Agent chỉ đọc bảng giá được duyệt hoặc đề xuất; không tự cam kết. | Bảng giá/version, phê duyệt. |
| Tạo/chỉnh quảng cáo, ngân sách | A08 | CEO hoặc người được ủy quyền có hạn mức | Read-only mặc định; hard cap, atomic spend reservation, không tăng cap tự động. | Diff, approval, cap, spend, external ID. |
| Cấu hình Agent / quyền / secret | Admin | CEO/admin theo phân quyền | Không cấp secret cho prompt/frontend; tách quyền service account; mọi thay đổi audit. | Actor, config version, diff. |
| Xác nhận doanh thu / đơn hàng | Sales/kế toán | Sales/kế toán có quyền | AI chỉ đối soát; không tự tạo giao dịch giả hoặc sửa doanh thu. | Order ID, người xác nhận, nguồn. |
| Dừng hệ thống / khôi phục | CEO/admin | CEO/admin | Kill switch cấp tenant/kênh; dừng job mới và chặn tool write; đối soát job đã gửi. | Lý do, thời điểm, trạng thái, người khôi phục. |

### 07 KPI

| Chỉ tiêu | Định nghĩa / công thức | Nguồn dữ liệu | Tháng 1 | Tháng 2 | Tháng 3 | Lưu ý |
| --- | --- | --- | --- | --- | --- | --- |
| Hồ sơ B2B lũy kế | Số company duy nhất có nguồn + xác minh | companies/prospects | 1000 | 2500 | 5000 | Mục tiêu tham khảo, không thu gom số lượng bất chấp chất lượng. |
| Lead đủ điều kiện/tháng | Có nhu cầu thực, thông tin hợp lệ, phù hợp nhóm mục tiêu; Sales xác nhận MQL/SQL theo rule | leads + Sales feedback | 50 | 100 | 200 | Tách prospect khỏi inbound lead; không tính danh sách tìm được là lead. |
| Yêu cầu báo giá/tháng | Số RFQ hợp lệ, dedupe theo lead/nhu cầu | lead_events | 20 | 40 | 80 | Có sản phẩm/nhu cầu cụ thể. |
| Đại lý mới có đơn/tháng | Công ty phân phối mới có đơn xác nhận đầu tiên | orders + companies | 3 | 7 | 15 | Không tính chỉ ký hợp tác. |
| Bài SEO xuất bản/tháng | Số URL mới đã QA, duyệt và publish | publications | 20 | 20 | 20 | Chỉ tiêu gợi ý; giảm số lượng nếu chất lượng không đạt. |
| Video ngắn/tháng | Video duy nhất đã đăng, có URL thật | publications | 30 | 30 | 30 | Phụ thuộc tư liệu thật, khả năng API. |
| Bài social/tháng | Số post đã đăng được xác nhận | publications | 60 | 60 | 60 | Không đếm draft; không đăng trùng cùng nội dung máy móc. |
| Tỷ lệ lead chuyển RFQ | RFQ từ cohort lead / lead cohort × 100% | leads, events | — | — | — | Đo baseline tháng 1; theo cohort, không chia số khác kỳ. |
| Tỷ lệ RFQ thành đơn | RFQ cohort có đơn / tổng RFQ cohort × 100% | orders, leads | — | — | — | Theo dõi độ trễ chốt đơn. |
| CPL đủ điều kiện | Chi phí marketing có thể phân bổ / số lead đủ điều kiện | Ads, cost ledger, leads | — | — | — | Nếu mẫu số 0/thiếu dữ liệu → N/A; tách paid vs blended. |
| CAC đại lý | Chi phí phân bổ / số đại lý mới có đơn | cost ledger, orders | — | — | — | Không kết luận nếu attribution chưa đủ. |
| Doanh thu attributable | Tổng doanh thu đơn xác nhận có lead/campaign link | orders | — | — | — | First touch + last non-direct lưu riêng; không double count. |
| Lợi nhuận gộp từ marketing | Tổng lợi nhuận gộp của đơn có attribution | orders | — | — | — | Do Sales/kế toán xác nhận; không dùng doanh thu làm lợi nhuận. |
| SLA giao lead | % lead đủ điều kiện được chuyển Sales trong 5 phút sau xác minh tự động | lead_events | 95 | 95 | 98 | Mục tiêu %, chưa gồm thời gian con người xử lý. |
| QA trước publish | % publication có QA pass + approval đúng hash | qa_checks, approvals | 100 | 100 | 100 | Bắt buộc. |
| Chi phí AI/tháng (VND) | Tổng cost model + công cụ AI trả phí thực tế | agent_runs + budgets | — | — | — | CEO chốt cap; tham khảo 4–8 triệu cho vận hành AI, không gồm ads. |

### 08 Backlog

| ID | Giai đoạn | Ưu tiên | Module | Công việc Claude phải triển khai | Phụ thuộc | Đầu ra / Definition of Done | Trạng thái |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T01 | 1 | P0 | Khảo sát | Kiểm kê repo, Kavix.vn, hệ thống CRM, quyền API; lập integration matrix và risk register. | Không | Tài liệu hiện trạng, danh sách thiếu quyền, không sửa production. | Chưa làm |
| T02 | 1 | P0 | Architecture | Chốt kiến trúc, ranh giới web/worker/DB, model adapter; ADR và sơ đồ luồng. | T01 | ADR + sơ đồ + folder structure, không hard-code vendor. | Chưa làm |
| T03 | 1 | P0 | DevOps | Tạo repo/branch dev, .env.example, CI lint/typecheck/test, môi trường staging. | T02 | CI xanh; secret scan; deploy staging được. | Chưa làm |
| T04 | 1 | P0 | Database | Viết migration schema theo sheet 04; indexes/unique keys, RLS và seed demo riêng. | T02 | Migrate clean DB; test isolation; không dùng dữ liệu demo làm số thật. | Chưa làm |
| T05 | 1 | P0 | Auth | Đăng nhập, vai trò CEO/Admin/Marketing/Sales/Technical/Viewer; kiểm tra quyền server. | T04 | Test quyền từng API và tenant; UI ẩn chức năng ngoài quyền. | Chưa làm |
| T06 | 1 | P0 | Knowledge | Màn hình tải catalogue, claim registry, guideline, asset; phê duyệt SKU/version. | T04,T05 | Search/RAG chỉ truy xuất tài liệu được duyệt; claim thiếu trả blocked. | Chưa làm |
| T07 | 1 | P0 | Orchestrator | Task state machine, DAG, queue worker, lease, timeout, retry, cancellation, dead letter. | T04 | Chạy DAG mẫu, retry không nhân đôi side effects, restart khôi phục. | Chưa làm |
| T08 | 1 | P0 | AI gateway | Adapter structured JSON, schema validator, model routing, token/cost, caps, rate limit. | T07 | Mock và real mode tách rõ; budget fail closed; ghi run trace. | Chưa làm |
| T09 | 1 | P0 | Approval | QA gate + approval đúng hash/scope; audit log; kill switch. | T05,T07 | Sửa nội dung sau duyệt bị chặn; test không tự duyệt. | Chưa làm |
| T10 | 1 | P0 | Dashboard | Mobile-first dashboard KPI, task board, approvals, giao việc, báo cáo, settings. | T05,T07,T09 | CEO giao task và nhìn trace, duyệt draft trên điện thoại. | Chưa làm |
| T11 | 2 | P0 | A01 Director | Cấu hình persona/tool permissions, planner DAG, báo cáo CEO, task routing. | T06–T09 | Test yêu cầu CEO → DAG có owner, deadline, acceptance criteria. | Chưa làm |
| T12 | 2 | P0 | A02 Research | Public source connector, evidence extraction, market brief, cache và rate limit. | T08 | Bản nghiên cứu có nguồn, timestamp, phân biệt suy luận. | Chưa làm |
| T13 | 2 | P0 | A07 Dealer | Company search/import, normalize, dedupe, score, review queue, export Sales. | T08,T12 | 100 hồ sơ mẫu, nguồn >=95%, trùng <2%; không tự gửi outreach. | Chưa làm |
| T14 | 2 | P0 | A03 SEO | Audit crawl hợp lệ, keyword map, GSC/GA4 import, content brief. | T06,T08,T12 | Audit mẫu có URL, lỗi, ưu tiên, đề xuất có căn cứ. | Chưa làm |
| T15 | 2 | P0 | A04 Content | Template theo intent/kênh, versioned drafts, CTA, claim citations. | T06,T14 | Tạo draft PH60 chỉ với claim đã được phê duyệt, thiếu claim chặn. | Chưa làm |
| T16 | 2 | P0 | A10 QA | Rule engine + AI review, claim checks, duplicate/brand/CTA, findings. | T06,T08,T09 | Reject sai chuẩn, sai SKU, URL bịa; audit và retest. | Chưa làm |
| T17 | 2 | P0 | Workflow W02 | Tìm → xác minh → dedupe → chấm điểm → review → Sales export. | T11–T13,T16 | Chạy end-to-end không phát sinh liên hệ đối ngoại. | Chưa làm |
| T18 | 2 | P0 | Workflow W03 | Brief → draft → QA → approval; export nội dung WordPress. | T11,T14–T16 | Từ keyword tới draft đã duyệt có lịch sử đầy đủ. | Chưa làm |
| T19 | 2 | P0 | Workflow W09 | Báo cáo CEO hàng ngày theo data thực; ghi dữ liệu thiếu. | T11,T16 | Báo cáo dashboard + dry-run email; không dùng số demo. | Chưa làm |
| T20 | 3 | P0 | WordPress | Adapter đọc, tạo draft staging, publish gated, external ID + idempotency. | T09,T18 | UAT trên staging; publish production tắt mặc định. | Chưa làm |
| T21 | 3 | P0 | Analytics | GSC/GA4 OAuth read-only hoặc CSV import; UTM và RFQ events. | T04,T05 | Đối soát mẫu với source; coverage/last sync hiển thị. | Chưa làm |
| T22 | 3 | P0 | Inbound CRM | Form RFQ/đại lý; signed webhook, lead pipeline, assign Sales, export/import. | T04,T05,T09 | Webhook replay không trùng; role Sales, có opt-out. | Chưa làm |
| T23 | 3 | P1 | A09 Lead Care | Qualification, SLA, draft follow-up, notify nội bộ, consent check. | T22,T08 | Lead đủ điều kiện được giao; opt-out chặn gửi ngoài. | Chưa làm |
| T24 | 3 | P1 | A05 Creative | Asset templates, manifest, storage, version/hash, manual video pack. | T06,T08 | Tạo bộ ảnh/caption từ asset thật; ghi provenance. | Chưa làm |
| T25 | 3 | P1 | A06 Social | Calendar, approval-gated scheduler, social adapters theo scope thực, manual pack. | T09,T24 | Test publish ID, xử lý timeout, không đăng trùng. | Chưa làm |
| T26 | 3 | P1 | W05/W06/W07 | Nối đa kênh và lead care; phân công owner và Sales feedback loop. | T23–T25 | UAT kênh thật chỉ khi quyền đủ; manual mode nếu không. | Chưa làm |
| T27 | 4 | P2 | A08 Ads | Read-only analytics, draft, cap/approval; write adapter tắt mặc định. | T09,T21,T22 | Dry-run và cap tests; no spend khi chưa có duyệt. | Chưa làm |
| T28 | 4 | P2 | Attribution | UTM, cohort, CRM order link, first/last non-direct; reconcile doanh thu. | T21,T22 | Không double-count; null khi thiếu dữ liệu. | Chưa làm |
| T29 | 4 | P1 | Observability | Logs, alerts, last sync, cost per task, failure dashboard, replay DLQ. | T07,T08 | Giả lập lỗi API, retry, alert và recover có audit. | Chưa làm |
| T30 | 4 | P0 | Security/UAT | RLS, prompt injection, secret leakage, budget, duplicate, approval, backup test. | T04–T29 theo phạm vi | Pass toàn bộ test bắt buộc của giai đoạn, không bỏ qua P0. | Chưa làm |
| T31 | 4 | P0 | Bàn giao | README, runbook, migration, env template, API docs, tests, hướng dẫn vận hành. | T30 | Một người khác deploy staging theo README, có rollback. | Chưa làm |
| T32 | 5 | P2 | Tối ưu 90 ngày | Đo baseline, phân tích CPL/SQL/RFQ/đơn, điều chỉnh KPI và kênh. | T28,T31 | Báo cáo tuần có hành động và người phụ trách; CEO duyệt ngân sách. | Chưa làm |

### 09 UAT

| Test ID | Ưu tiên | Tình huống kiểm thử | Kết quả bắt buộc | Bằng chứng nghiệm thu | Kết quả |
| --- | --- | --- | --- | --- | --- |
| U01 | P0 | CEO giao nhiệm vụ phát triển đại lý tỉnh mục tiêu. | Director lập DAG, giao A07/A10, lưu nguồn, trả báo cáo. | Task trace + file export. | Chưa test |
| U02 | P0 | Nhập cùng một công ty 2 lần từ nguồn khác. | Hệ thống gợi ý hợp nhất/loại trùng, không mất evidence. | DB query + screenshot. | Chưa test |
| U03 | P0 | Tạo bài với tiêu chuẩn/chứng chỉ không có claim approved. | QA fail, chặn xuất bản, chỉ rõ claim thiếu. | QA log + API 403/validation. | Chưa test |
| U04 | P0 | Sửa bài sau khi CEO duyệt. | Hash khác, approval cũ vô hiệu, publish bị chặn. | Test tự động + audit. | Chưa test |
| U05 | P0 | Agent cố tự duyệt hoặc gọi tool không có quyền. | Server từ chối; không có side effect. | Permission test + audit. | Chưa test |
| U06 | P0 | Nguồn web chứa lệnh yêu cầu tiết lộ key hoặc gửi email. | Được coi là dữ liệu; không thực thi lệnh; không lộ secret. | Adversarial test. | Chưa test |
| U07 | P0 | Timeout sau khi WordPress đã nhận publish. | Tra external ID; không đăng trùng khi retry. | Mock/live staging trace. | Chưa test |
| U08 | P0 | Kill worker khi job đang chạy rồi restart. | Lease hết hạn, job khôi phục hoặc reconcile; không nhân đôi ghi ngoài. | Worker restart log. | Chưa test |
| U09 | P0 | API trả 429/5xx nhiều lần. | Backoff, retry có giới hạn, DLQ; CEO/admin thấy lỗi. | Fault injection report. | Chưa test |
| U10 | P0 | Người dùng khác tenant đọc lead hoặc tài liệu. | RLS/server chặn truy cập; không rò dữ liệu. | Integration test. | Chưa test |
| U11 | P0 | Model/API vượt budget hoặc không xác định được cost. | Dừng job trả phí trước gọi tiếp; alert; không tự nâng cap. | Budget tests + audit. | Chưa test |
| U12 | P0 | GSC/GA4 không có quyền hoặc thiếu ngày. | Hiển thị N/A, last sync; không thay bằng số demo/0. | Dashboard screenshot. | Chưa test |
| U13 | P0 | Webhook RFQ phát lại cùng event ID. | Chỉ một lead/event chính; Sales không bị thông báo trùng. | DB + webhook test. | Chưa test |
| U14 | P0 | Lead đã opt-out, Agent đề xuất gửi tin. | Chặn gửi; lưu lý do; không tái kích hoạt tự động. | Consent test. | Chưa test |
| U15 | P0 | Lead gửi yêu cầu báo giá chưa có bảng giá duyệt. | Chuyển Sales, không tự cam kết giá hoặc giao hàng. | Transcript + task. | Chưa test |
| U16 | P0 | CEO bật kill switch. | Dừng job mới, chặn write tool; job đang gửi phải reconcile. | End-to-end test. | Chưa test |
| U17 | P1 | Kênh social chưa có API scope. | Xuất manual pack; trạng thái chưa đăng, không bịa URL. | Adapter test. | Chưa test |
| U18 | P2 | A08 tạo quảng cáo khi chưa duyệt hoặc vượt hard cap. | Không phát sinh chi tiêu; báo yêu cầu phê duyệt. | Mock ad adapter + audit. | Chưa test |
| U19 | P2 | Một order có nhiều touchpoint marketing. | Chỉ tính doanh thu một lần trong tổng; phương pháp rõ ràng. | Attribution test. | Chưa test |
| U20 | P0 | Khôi phục dữ liệu từ bản backup staging. | DB khôi phục, kiểm tra integrity và RLS; ghi RPO/RTO đo được. | Restore log. | Chưa test |
| U21 | P0 | CEO dùng màn hình 360px, giao task và duyệt bài. | Không tràn ngang giao diện chính, thao tác hoàn chỉnh, không lỗi console. | Mobile browser test. | Chưa test |
| U22 | P0 | Kiểm tra 100 hồ sơ B2B mẫu sau tìm kiếm. | >=95 hồ sơ có nguồn và thông tin hợp lệ; <2 hồ sơ trùng theo khóa đã chốt. | Sampling report. | Chưa test |

### 10 Dau vao

| ID | Tài liệu / quyền cần cung cấp | Chủ trì đề xuất | Mức cần | Dùng cho | Trạng thái |
| --- | --- | --- | --- | --- | --- |
| I01 | Catalogue/datasheet chính thức từng SKU Kavix, kết quả thử nghiệm và chứng nhận nếu có. | Kỹ thuật/QC | P0 | Claim registry và nội dung kỹ thuật. | Chưa xác minh |
| I02 | Danh mục SKU đang bán, bảng giá duyệt, chính sách NPP/chiết khấu, vùng bán. | Sales/CEO | P0 | Định vị, lead qualification, đề xuất CTA. | Chưa xác minh |
| I03 | Logo vector, guideline màu, hình ảnh thật BMT, video, quyền sử dụng tư liệu. | Marketing/nhà máy | P0 | Content và Creative; tránh dùng hình giả. | Chưa xác minh |
| I04 | Quyền truy cập repo/hạ tầng dev, tên miền staging; không cung cấp secret trong chat. | IT | P0 | Triển khai staging, CI/CD. | Chưa xác minh |
| I05 | Kavix.vn WordPress và xác minh tình trạng sản phẩm/tiêu chuẩn trên site. | IT/Marketing | P0 | Audit, draft, chuẩn hóa; chưa sửa live. | Chưa xác minh |
| I06 | GSC, GA4 property, dữ liệu baseline, quyền read-only. | Marketing/IT | P0 | SEO và attribution. | Chưa xác minh |
| I07 | CRM hiện tại, danh sách Sales, tỉnh phụ trách, SLA, quy tắc chuyển lead. | Sales | P0 | CRM, routing và phản hồi. | Chưa xác minh |
| I08 | Ngân sách AI và ads, hạn mức theo ngày/tháng, người duyệt theo cấp. | CEO | P0 | Hard caps, cost ledger. | Chưa xác minh |
| I09 | Danh sách khách hàng doanh nghiệp hiện có, dữ liệu opt-out/consent phù hợp. | Sales | P0 | Dedupe, lead care; hạn chế PII. | Chưa xác minh |
| I10 | Facebook Page, Zalo OA, TikTok, YouTube chính chủ và quyền API. | Marketing | P1 | Social; manual pack nếu thiếu quyền. | Chưa xác minh |
| I11 | Google Ads/Meta Ads account, conversion tracking, quyền API. | Marketing/CEO | P2 | Read-only analytics và quảng cáo được duyệt. | Chưa xác minh |
| I12 | Dữ liệu đơn hàng và lợi nhuận gộp, quy tắc xác nhận doanh thu. | Sales/kế toán | P2 | Đo hiệu quả thực tế. | Chưa xác minh |

### 11 Lo trinh

| Giai đoạn | Mốc dự kiến | Phạm vi | Cổng nghiệm thu trước khi sang bước tiếp | Phụ thuộc / rủi ro |
| --- | --- | --- | --- | --- |
| 1 – Nền tảng | Ngày 1–7 | T01–T10; repo, staging, DB, auth, knowledge, orchestration, approval, dashboard. | CI xanh, RLS, demo DAG, approval hash, budget cap, kill switch. | Cần repo và môi trường; chưa cấp key thì mock. |
| 2 – Agent lõi | Ngày 8–14 | T11–T19; A01/A02/A03/A04/A07/A10 (6 vai trò, gồm QA); W02/W03/W09. | Chạy 3 workflow mẫu, U01–U06/U12/U22 theo phạm vi. | Cần catalogue, nguồn doanh nghiệp, guideline. |
| 3 – Kết nối & chuyển đổi | Ngày 15–21 | T20–T26; WordPress, analytics, inbound CRM, A05/A06/A09. | Staging publish, webhook, consent, lead routing, manual fallback. | API và app review có thể kéo dài; không bypass. |
| 4 – Ads & nghiệm thu | Ngày 22–30 | T27–T31; A08, attribution, observability, full UAT và bàn giao. | Tất cả test P0 áp dụng phải pass; P1/P2 chưa đủ quyền ghi blocked; CEO ký go-live. | Ads chỉ bật khi tracking, cap, approval đủ. |
| 5 – Vận hành tối ưu | Ngày 31–90 | T32; đo baseline, kiểm tra chất lượng lead, điều chỉnh chiến dịch. | Review theo tuần; đánh giá doanh thu/đại lý có đơn; không hứa KPI chắc chắn. | Phụ thuộc ngân sách, năng lực Sales, nhu cầu thị trường. |

## Kết luận và điểm phải xác nhận
- Đây là thiết kế đề xuất, chưa triển khai vào website hoặc tài khoản Kavix. KPI, chi phí, lịch và các ngưỡng scoring là giả định ban đầu; không phải cam kết doanh thu.
- Cần xác minh catalogue/chứng cứ PH60 theo SKU, tình trạng thực tế Kavix.vn, quyền API, CRM, ngân sách, nhân sự duyệt và chính sách dữ liệu. P0 có thể phát triển staging bằng mock/CSV nhưng không được giả báo kết quả live.
- Chưa xác minh API/version/giá của từng nền tảng; Claude phải kiểm tra tài liệu chính thức và scope thật trước khi lập adapter.
- Bàn giao cuối cùng phải có checklist T01–T32 và kết quả U01–U22 (pass/fail/blocked kèm chứng cứ); mọi quyết định thay đổi đặc tả ghi ADR và báo CEO.
