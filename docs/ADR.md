# ADR — Quyết định kiến trúc

Mỗi mục: bối cảnh → quyết định → hệ quả. Mục nào lệch đặc tả có ghi rõ.

## ADR-01 Next.js 15 + TypeScript, một repo cho web và worker (worker chạy dạng tick trên Vercel — xem ADR-15)
Web (server components + server actions, mobile-first) và worker dùng chung thư viện `src/core`. Worker chạy tiến trình riêng (`npm run worker`), không dùng request web làm hàng đợi.

## ADR-02 PostgreSQL là nguồn chân lý; schema riêng `kmc`
Mọi bảng nằm trong schema `kmc`, không phải `public` → anon/publishable key của Supabase không truy cập được qua PostgREST. Dự án Supabase riêng `kavix-marketing-staging`, không dùng chung DB sản xuất BMT.

## ADR-03 RLS bắt buộc (FORCE) + role tối thiểu
39 bảng bật và FORCE RLS theo `org_id = kmc.current_org()`. Mỗi giao dịch của app: `SET LOCAL ROLE kmc_web|kmc_worker` + `set_config('app.org_id')`. Thiếu ngữ cảnh tổ chức → không thấy dòng nào (fail closed). Một số hàm cần chạy xuyên tenant (tra cứu đăng nhập, lấy việc từ hàng đợi, lịch) là SECURITY DEFINER do role NOLOGIN `kmc_definer` sở hữu, `search_path` cố định.
Hệ quả: sao lưu logic phải chạy bằng role chủ có BYPASSRLS (Supabase `postgres` có sẵn) — xem Runbook.

## ADR-04 Xác thực: tự quản (scrypt + session cookie) thay vì Supabase Auth — *lệch đặc tả*
Đặc tả gợi ý Supabase Auth. Chọn tự quản vì: (1) chạy được trên mọi Postgres để kiểm thử thật; (2) không cần đồng bộ hai nguồn người dùng; (3) không cho tự đăng ký. Mật khẩu scrypt, cookie httpOnly/SameSite=Lax, phiên 12 giờ lưu hash token, khóa 15 phút sau 5 lần sai, đổi mật khẩu thu hồi mọi phiên. Có thể chuyển sang Supabase Auth sau (thay `auth-core.ts`) nếu anh muốn SSO/MFA.

## ADR-05 Hàng đợi bền vững trên Postgres
`tasks` là hàng đợi: `FOR UPDATE SKIP LOCKED`, lease + heartbeat, reaper trả việc về hàng đợi khi worker chết, backoff mũ + jitter, tối đa 3 lần (cấu hình được), DLQ có replay thủ công. DAG qua `task_dependencies` có trigger chặn vòng lặp. Không dùng n8n làm nguồn chân lý.

## ADR-06 Agent = cấu hình phiên bản + handler theo bước workflow
10 Agent lưu trong `agent_configs` (bất biến theo phiên bản; mỗi lượt chạy ghi phiên bản đã dùng). Handler gắn theo (workflow, bước). Bước không có handler → bị chặn, không giả lập.

## ADR-07 AI gateway fail-closed, không hard-code model
`generateStructured()` gọi Anthropic (tool use bắt buộc) hoặc OpenAI (json_schema). Gọi thật chỉ khi đủ: provider+model cấu hình, giá đã nhập có link nguồn, API key ở máy chủ, CEO duyệt hạn mức. Chi phí = token API trả về × bảng giá (không do model tự khai). Mất kết nối sau khi gửi → chi phí "không rõ" → chặn chi tiêu đến khi đối soát. Không có model ID nào được hard-code.

## ADR-08 Chế độ chạy: luật / AI thật / mock
Khi chưa có AI, Agent vẫn làm phần xác định được bằng luật (nhập/dedupe/chấm điểm, QA, KPI, kế hoạch theo từ khóa, bản khung bài viết) và ghi rõ "Luật (không AI)". Mock chỉ bật bằng `AI_MODE=mock`, bị từ chối khi `APP_ENV=production`, luôn gắn nhãn MOCK.

## ADR-09 Phê duyệt theo hash do DB tính
Hash phiên bản nội dung tính bằng trigger (sha256). Phiên bản bất biến. Phiên bản mới → trigger chuyển các approval của hash cũ sang `superseded`. Người duyệt phải gửi đúng hash đang xem; không tự duyệt (kiểm tra ở app và ràng buộc CHECK trong DB).

## ADR-10 Mọi tác động ra ngoài qua outbox
`executeAction()` kiểm tra allowlist, kill switch, approval (loại, đối tượng, hash, phạm vi, hạn), opt-out; ghi outbox có khóa idempotency. Dispatcher kiểm tra lại trước khi gọi adapter; kết quả "không rõ" được đối soát (tra slug WordPress) trước khi thử lại.

## ADR-11 Nội dung web là dữ liệu không tin cậy
Trang web thu thập chỉ vào model trong thẻ `<untrusted_data>` (thẻ đóng bị vô hiệu hóa), system prompt có quy tắc an toàn, đề xuất hành động ngoài allowlist bị loại, nguồn không thuộc danh sách đã thu thập bị loại, chuỗi giống khóa bí mật bị che. Fetch có chống SSRF, robots.txt, giới hạn tốc độ và kích thước.

## ADR-12 QA = luật trước, AI sau
Bộ luật `qa-rules-v1` (tiêu chuẩn/chứng nhận phải có claim đã duyệt đúng SKU, từ tuyệt đối, cam kết giá/giao hàng, URL chưa xác minh, CTA, trùng lặp, so sánh đối thủ, nội dung giữ chỗ). AI chỉ được thêm phát hiện, không lật FAIL thành PASS.

## ADR-13 Không dùng số giả
KPI không đo được trả `null` và hiển thị N/A kèm lý do; báo cáo ghi thời điểm dữ liệu và nguồn chưa đồng bộ.

## ADR-14 Tối ưu token: luật trước, model rẻ trước, nâng khi chất lượng không đạt
Bối cảnh: CEO yêu cầu tối thiểu chi phí/việc đạt và chi phí/lead đủ điều kiện, giữ đúng kỹ thuật.
Quyết định: (1) logic thường chạy bằng code/SQL/luật; (2) gateway định tuyến theo tầng `cheap` → `strong`, chỉ nâng khi hàm kiểm tra chất lượng (luật QA) báo lỗi và Agent được phép; (3) cache kết quả theo hash yêu cầu, prompt caching chỉ khi đã có giá cache; (4) việc không gấp gửi Batch API, kết quả vào cache rồi đánh thức việc; (5) mỗi lượt gọi ghi `kmc.llm_calls` (append-only) — nguồn số liệu cho Token Budget Manager; (6) giới hạn token vào/ra, số lượt gọi/việc, số lần nâng theo phiên bản cấu hình Agent; (7) chọn model bằng benchmark ≥2 cấu hình trên cùng bộ ca, chấm bằng luật (không dùng LLM chấm).
Hệ quả: khi chưa có API key/giá, mọi bước vẫn chạy bằng luật; chưa có số benchmark thật nên chưa chốt model.

## ADR-15 Worker dạng "tick" trên Vercel thay cho tiến trình chạy liên tục
Bối cảnh: CEO chọn chạy web và worker bằng Vercel (06/12/2026). Vercel function không chạy nền liên tục; Cron gói Hobby chỉ 1 lần/ngày.
Quyết định: `/api/cron/tick` (bảo vệ bằng CRON_SECRET, so sánh hằng thời gian, thiếu secret → 401) chạy một vòng giới hạn thời gian; Supabase pg_cron + pg_net gọi mỗi phút; Vercel Cron 1 lần/ngày làm dự phòng; sau mỗi thao tác/webhook chạy ngay việc sẵn sàng bằng `after()`. Kết nối qua transaction pooler với role `kmc_app`; giới hạn đăng nhập sai chuyển sang DB (migration 0006) vì nhiều instance.
Hệ quả: độ trễ tối đa ~1 phút cho việc theo lịch; không cần VPS. Giữ `npm run worker` cho trường hợp chuyển sang máy chủ riêng.
