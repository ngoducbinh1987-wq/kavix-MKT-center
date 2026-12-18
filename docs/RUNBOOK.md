# RUNBOOK — vận hành, deploy, sự cố, rollback

## 1. Thành phần
| Thành phần | Chạy ở đâu | Cách chạy |
|---|---|---|
| Web (Next.js) | Vercel, vùng `sin1` (gần Supabase Singapore) | Deploy từ GitHub nhánh `dev` |
| Worker | Vercel function `/api/cron/tick` (≤ 300 giây/lần) | Supabase `pg_cron` gọi mỗi phút; Vercel Cron gọi 1 lần/ngày làm dự phòng; ngoài ra mỗi thao tác của người dùng/webhook chạy việc sẵn sàng ngay sau khi trả trang (`after()`) |
| Database | Supabase `kavix-marketing-staging` (ref `efjtciauswcucbteyxaa`), schema `kmc` | `npm run db:migrate` (role postgres) |

Worker không chạy liên tục: mỗi "tick" làm bảo trì (thu hồi lease), bắn lịch, gửi outbox, Batch API, rồi chạy việc sẵn sàng; chỉ nhận việc mới khi còn ≥ 150 giây để kịp gọi model (timeout 90 giây). Nếu function bị dừng giữa chừng, lease hết hạn và việc được chạy lại (các bước idempotent). Có thể chuyển sang `WORKER_MODE=process` + `npm run worker` trên VPS mà không đổi code.

## 2. Deploy staging lần đầu (Vercel)
1. Login role riêng `kmc_app` (NOINHERIT, không BYPASSRLS, chỉ là thành viên `kmc_web`, `kmc_worker`) — đã tạo trên staging 06/12/2026. Đổi mật khẩu: SQL Editor `alter role kmc_app password '...'` rồi cập nhật `DATABASE_URL` trên Vercel.
2. `DATABASE_URL` = chuỗi **Transaction pooler** (cổng 6543) với user `kmc_app.efjtciauswcucbteyxaa`, thêm `?sslmode=require`.
3. Biến môi trường Vercel (Production + Preview): `DATABASE_URL`, `APP_ENV=staging`, `DEFAULT_ORG_SLUG=kavix`, `WORKER_MODE=serverless`, `CRON_SECRET`, `WEBHOOK_SECRET_WEBSITE_FORM`, `AI_MODE=real`; thêm `ANTHROPIC_API_KEY`/`OPENAI_API_KEY` khi bật AI.
4. Migration: 0001–0006 đã áp lên staging (ghi trong `kmc_meta.migrations`). Lần sau: `DATABASE_URL=<postgres url> npm run db:migrate`.
5. Lịch mỗi phút (Supabase): `pg_cron` + `pg_net` gọi `GET https://<domain>/api/cron/tick` với header `Authorization: Bearer <CRON_SECRET>`; secret lưu trong Supabase Vault (`vault.secrets`, tên `kmc_cron_secret`), không ghi trong mã.
6. Tạo tài khoản CEO (mật khẩu một lần chỉ in ra terminal): `DATABASE_URL=... npm run user:create -- --email <email> --name "Ngô Đức Bình" --role ceo`
7. Kiểm tra `GET /api/health` → `{"ok":true}`; Cài đặt → Agent hiển thị đủ 10 Agent; Token & chi phí hiển thị hạn mức 2.000.000 đ/tháng.

## 3. Bật AI thật (khi anh duyệt)
1. Đặt `ANTHROPIC_API_KEY` (hoặc `OPENAI_API_KEY`) trên máy chủ (Vercel → Environment Variables).
2. Cài đặt → Agent, model & lịch → nhập giá model: input/output, giá đọc/ghi cache (nếu nhà cung cấp công bố), hệ số Batch (vd 0,5), tỷ giá, link trang giá + ngày kiểm tra. Giá USD nhập dạng 3.75 hoặc 3,75.
3. Đặt tuyến: tầng rẻ (mặc định cho mọi Agent) và tầng mạnh (chỉ A04, A10 được nâng khi luật QA báo lỗi).
4. Chạy `npm run bench` (tốn tiền, tính vào hạn mức) → xem Token & chi phí → Benchmark; giữ cấu hình có chi phí/ca đạt thấp nhất mà vẫn đạt chất lượng.
5. Ngân sách: CEO đã duyệt ai:month 2.000.000 đ, ai:day 70.000 đ (06/12/2026). Hạn mức tự chuyển sang ngày/tháng mới. Cảnh báo 80%, chặn 100%.
6. Theo dõi: /analytics/cost (chi phí theo model/Agent/chiến dịch/việc, tỷ lệ dùng lại kết quả, chi phí/lead đủ điều kiện).
Thiếu bất kỳ bước nào → hệ thống vẫn chạy bằng luật, không gọi model.

## 4. Nối form kavix.vn
1. Sao lưu kavix.vn (All-in-One WP Migration → Xuất → Tệp) trước khi bật plugin.
2. Plugin `kavix-kmc-webhook` 0.5.0 (10/12/2026: gclid/gbraid/wbraid/fbclid/utm_id, cookie 90 ngày ghi bằng JS vì LiteSpeed Cache; Meta Pixel PageView + Lead khi form gửi thành công, mã Pixel ở Cài đặt → KAVIX Webhook): gói tại `https://kavix-mkt-center.vercel.app/downloads/kavix-kmc-webhook-0.5.0.zip` (mã nguồn `integrations/wordpress/`). Cài: `wp plugin install <url>` hoặc Plugin → Cài mới → Tải lên.
3. Kích hoạt → Cài đặt → KAVIX Webhook → dán `WEBHOOK_SECRET_WEBSITE_FORM` (giống trên Vercel). Chưa có khóa thì plugin không gửi gì.
4. Thử: gửi 1 form nội bộ có ghi "TEST NỘI BỘ" → lead xuất hiện ở CRM → Lead; trang KAVIX Webhook hiện "HTTP 200".
5. Gỡ: tắt plugin (form vẫn gửi email như cũ).
6. Bản 0.6.0 (18/12/2026): thêm API cho A01 quản trị SEO (`kmc/v1/site`, `seo/{id}`, `redirects`), 301 và sự kiện GTM `kavix_lead`/`kavix_contact`. Gói `.../downloads/kavix-kmc-webhook-0.6.0.zip`. Bản 0.6.1: thêm gtag generate_lead/contact cho GA4. Bản 0.6.2: đếm chữ trang Flatsome UX Builder đúng (giữ chữ trong shortcode). Xem docs/seo/README.md.

## 5. Kill switch & sự cố
- Dừng mọi việc mới + mọi ghi ra ngoài: Cài đặt → Kill switch "all" → Bật (ghi lý do). API: `POST /api/control/kill-switch`.
- Việc đang chạy dừng ở điểm kiểm tra kế tiếp; outbox chờ → `blocked`; mục `unknown` được đối soát trước khi thử lại.
- Chi phí AI "không rõ" → Cài đặt → Ngân sách → nhập chi phí thực theo usage nhà cung cấp → Đối soát.
- Lỗi lặp → Cài đặt → DLQ → xem → Chạy lại (đối soát trước).

## 6. Sao lưu & khôi phục
- Chính: backup tự động của Supabase (gói Pro: hằng ngày; PITR là tùy chọn trả phí — chưa bật).
- Phụ (logic): `DATABASE_URL=<postgres url> scripts/backup.sh kmc-YYYYMMDD.dump` (role chủ có BYPASSRLS; Supabase `postgres` có sẵn).
- Khôi phục vào DB trống: `TARGET_URL=... scripts/restore.sh kmc-YYYYMMDD.dump` rồi kiểm tra như `docs/evidence/u20-restore.txt` (số dòng, hash nội dung, RLS FORCE, audit append-only).
- Đo cục bộ: 220 KB dữ liệu khôi phục trong khoảng 1 giây.

## 7. Rollback
- Code: Vercel → Promote bản deploy trước; worker: chạy lại image/commit trước.
- Database: migration chỉ thêm (không xóa cột). Rollback schema = khôi phục backup trước migration vào project mới rồi đổi `DATABASE_URL`. Không sửa file migration đã áp (script sẽ báo lỗi hash).
- WordPress: hệ thống chỉ tạo **bản nháp** trên staging; xóa bản nháp bằng tay nếu cần. Production bị khóa bởi `WP_ALLOW_PRODUCTION=no` + approval phạm vi production.

## 8. Kiểm tra định kỳ
- Hằng ngày: Tổng quan → Cảnh báo; Báo cáo CEO 07:00.
- Hằng tuần: Cài đặt → Nhật ký; DLQ; Supabase advisor (`security`).
- Trước mỗi lần bật kết nối mới: chạy `POST /api/integrations/:provider/test`.

## 9. Nguồn dữ liệu (cập nhật 06/12/2026)
| Nguồn | Cách nối | Cấu hình (không bí mật) | Bí mật (chỉ trên Vercel) |
|---|---|---|---|
| CRM nội bộ | Có sẵn | — | — |
| Form kavix.vn | Plugin `kavix-kmc-webhook` 0.2.0 (đã cài + bật 06/12) → Cài đặt → KAVIX Webhook | URL mặc định `/api/webhooks/website_form?org=kavix` | `WEBHOOK_SECRET_WEBSITE_FORM` (dán cùng giá trị vào plugin) |
| GA4 | Property `kavix.vn` ID **567496961** (tài khoản Bình Ngo 281068676); thẻ Google `GTM-M5BVGFMQ` ở Flatsome → Advanced → Header Scripts | `ga4.config.property_id` | `GOOGLE_SA_JSON` |
| Search Console | `https://kavix.vn/` (xác minh bằng thẻ meta qua Rank Math → google_verify) | `gsc.config.site_url` | `GOOGLE_SA_JSON` |
| Tài khoản dịch vụ | GCP project `kavix-mkt-center`, `kmc-reader@kavix-mkt-center.iam.gserviceaccount.com` — GA4: Người xem; GSC: Bị hạn chế; API bật: Search Console API, Analytics Data API | — | Khóa JSON → `GOOGLE_SA_JSON` |
| WordPress | Bản nháp thẳng trên kavix.vn, chế độ chỉ-nháp (`WP_DRAFTS_ON_PRODUCTION=yes`), user vai trò Contributor | `WP_PRODUCTION_URL=https://kavix.vn`, `WP_PRODUCTION_USER` | `WP_PRODUCTION_APP_PASSWORD` (Application Password) |
| Email nội bộ | Zoho Mail SMTP `smtppro.zoho.com:465` | `SMTP_USER`, `MAIL_FROM` | `SMTP_PASS` (mật khẩu ứng dụng Zoho) |
| AI (Anthropic) | Ngân sách đã duyệt | — | `ANTHROPIC_API_KEY` |
| Meta Ads | Trang quản lý tài sản **Công Ty Cổ Phần Cáp Chuyên Dụng BMT** (ID 3319056064952232); tài khoản quảng cáo `1439239198376791` (VND, giờ TP HCM); Trang: *Kavix Việt Nam*, *Kavix Việt Nam - NPP Mạnh Phương ND* (1471187176077636). Người dùng hệ thống `kmc-reader` (chỉ xem hiệu quả) | `META_AD_ACCOUNT_ID` | `META_ACCESS_TOKEN` (token người dùng hệ thống, quyền `ads_read`, `read_insights`) |
| Đơn hàng | Sales xác nhận đơn trong lead (CRM) | — | — |
| Tài liệu & hình ảnh | Supabase Storage kho `kavix-tai-lieu` (riêng tư) + `kmc.brand_assets` / `kmc.knowledge_docs`. Bản gốc trên NAS. Chi tiết: `docs/TAI_LIEU.md` | bucket `kavix-tai-lieu` | — (đọc bằng service role) |

- Đồng bộ Meta Ads: cùng nhịp 20 giờ; lần đầu nhập lịch sử 365 ngày, sau đó đọc lại 30 ngày. Ghi `metrics_daily` kênh `meta_ads`: `ad_spend_vnd`, `clicks`, `impressions`, `leads`, `messages`. Chỉ đọc, không tạo/sửa quảng cáo.
- Đồng bộ GA4/GSC: tick worker, tối đa 1 lần/20 giờ mỗi nguồn, đọc lại 30 ngày gần nhất (ghi đè, không trùng). Lỗi quyền → `health=error`, thử lại sau 20 giờ.
- Email: gửi các loại `ceo_report, lead_assigned, approval_pending, budget_alert, task_blocked, task_failed, prospects_unassigned` tới email của người nhận (bảng users). Đổi danh sách: `org_settings.email_kinds`. Tắt email cho từng người: `org_settings.email_opt_out` = mảng địa chỉ email, ví dụ `["ten@ihn.vn"]` (vẫn giữ tài khoản, quyền và thông báo trong ứng dụng). Chặn: Kill switch `channel:email`. Mỗi thông báo gửi tối đa 1 lần; thông báo cũ hơn 24 giờ không gửi.
- Kiểm tra: Cài đặt → Kết nối → nút **Kiểm tra** (chỉ đọc: không đăng bài, không gửi mail, không gọi model trả phí).

## 10. Lỗi thường gặp khi Agent chạy (cập nhật 06/12/2026)
| Mã lỗi | Nghĩa | Hệ thống tự làm | Người cần làm |
|---|---|---|---|
| `BUDGET_COST_UNKNOWN` | Một lượt gọi AI mất kết nối, chưa biết tốn bao nhiêu. **Không phải hết ngân sách** | Tạm dừng gọi AI, báo CEO 1 lần; đối soát xong mọi việc tự chạy tiếp | Cài đặt → Ngân sách: nhập chi phí thực tế |
| `BUDGET_EXCEEDED:ai:day` | Chạm hạn mức ngày | Mở lại lúc 0 giờ | CEO tăng hạn mức nếu cần |
| `OUTPUT_TRUNCATED` | Kết quả AI dài quá trần token | Tự gọi lại 1 lần với trần gấp đôi (≤ 16.000), tính đủ tiền | Chỉ khi vẫn lỗi: tăng `max_tokens` của Agent |
| `SCHEMA_INVALID:<trường>` | AI trả sai định dạng | Tự sửa lỗi nhẹ; A04/A10 thử model mạnh; A01 chạy lại sau 10 và 60 phút | Xem trường lỗi trong `kmc.llm_calls.error_code` |
| "credit balance is too low" / HTTP 401 | Tài khoản API hết tiền / khóa sai | Chuyển CEO | Nạp tiền / thay khóa |

Luồng bài viết: CEO **Duyệt** → tự tạo bản nháp WordPress. **Từ chối kèm lý do** → A04 sửa theo lý do → A10 kiểm → gửi duyệt lại. Từ chối ghi "Hủy bài" → dừng hẳn. Ghi chú khi duyệt đề xuất viết bài được chuyển cho A04.

## Báo cáo việc CEO giao (07/12/2026)
- Mỗi yêu cầu CEO giao ở ô "Giao việc cho đội AI" (W10) → A01 gửi ngay **báo cáo nhận việc**: phương án, hành động đã làm (chuỗi việc + đề xuất chờ duyệt), tình trạng, dự kiến xong, giờ hẹn báo cáo.
- Tới hẹn mà chưa xong → **báo tiến độ** (lý do, việc cần CEO, giờ xong mới); không dày hơn 4 giờ/lần. Việc CEO duyệt bắt đầu chạy → báo ngay. Chờ CEO duyệt/bổ sung → nhắc sau 24 giờ.
- Xong → **báo cáo kết quả**: kết quả từng chuỗi việc, số bước xong/lỗi, nội dung tạo ra/đã đăng, chi phí AI, việc đội AI đã làm trong ngày (với yêu cầu kiểu "báo cáo/làm được gì"), chỉ tiêu kinh doanh, số liệu kênh 7 ngày. Sau 8 lần báo mà chưa xong → đóng bằng báo cáo tổng hợp, nêu phần còn dở.
- Theo dõi: menu **Việc CEO giao** (`/ceo-tasks`) — mọi việc CEO giao, trạng thái thật (Đang làm / Chờ anh / Quá hẹn / Đã xong), dự kiến xong, báo cáo mới nhất. Việc giao trước 07/12 15:00 được đưa vào danh sách kèm báo cáo nhưng không gửi email. Kế hoạch W10 lỗi trước khi kịp báo → A01 báo CEO ngay kèm lý do.
- **A01 chuyên gia (07/12 16:00):** báo cáo nhận việc có phần "Em hiểu yêu cầu / Nhận định / Phương án" và báo cáo kết quả do A01 viết (việc W14, model mạnh) theo kiến thức chuyên gia marketing ngành cáp (`src/agents/knowledge/marketing_expert.ts`): trả lời thẳng câu hỏi → nhận định → đã làm → chưa đạt → kế hoạch (việc — ai — hạn — chỉ số) → cần anh quyết. Hỏi về website → A01 đọc hiện trạng kavix.vn (trang, bài, chuyên mục) qua REST công khai. Bản số liệu đầy đủ lưu trên trang việc. AI không khả dụng → gửi bản số liệu, ghi lý do. Chi phí ~1–3 nghìn đ/việc, trong trần A01 30.000 đ/ngày.
- Gửi: thông báo trong ứng dụng + email CEO (loại `ceo_task_report`), và hiện ở đầu trang việc `/tasks/<id>`. Không gọi AI (0 đ). Bảng `kmc.ceo_assignments`; quét trong `/api/cron/tick` (bước escalation).

## Trao đổi với A01 (07/12/2026)
- Menu **Trao đổi với A01** (`/chat`, thanh dưới điện thoại: "Trao đổi"). Mỗi việc CEO giao = một cuộc trao đổi: yêu cầu, mọi báo cáo của A01, tin CEO trả lời.
- CEO nhắn trong cuộc trao đổi → việc W20 (A01, model mạnh + kiến thức chuyên gia): trả lời và làm luôn việc CEO chỉ đạo rõ: giao việc mới (báo cáo về chính cuộc trao đổi), cho chạy lại việc bị chặn/lỗi kèm chỉ đạo (`input_json.ceo_notes` → tự chèn vào prompt của mọi Agent), dừng việc, ghi nhớ chỉ đạo lâu dài (`org_settings.ceo_guidance`, A01 dùng cho các quyết định sau). Không chi tiền, không liên hệ khách.
- Agent vướng mắc cần CEO quyết (ngân sách/giá) → nhắn câu hỏi vào cuộc trao đổi của việc đó (hoặc cuộc trao đổi riêng của Agent nếu không thuộc việc CEO giao); CEO trả lời ngay đó. Vướng mắc A01 tự xử lý trên việc CEO giao → tin báo "anh không cần làm gì".
- Bảng `kmc.threads`, `kmc.thread_messages` (không sửa/xóa tin). Việc giao trước đó được chép vào cuộc trao đổi theo đúng thời gian (không tính là chưa đọc).

## KMC 2.0 (07/12/2026) — vận hành, tắt khẩn cấp, rollback
- **Engine tự chủ** chạy trong `/api/cron/tick`, tối đa 1 lần/15 phút (`org_settings.autonomy_engine.interval_min`). Phát hiện sự kiện và lập việc bằng SQL/rule, không gọi AI. Việc dùng AI (W02/W03) chỉ mở khi: có dữ liệu mới, chi AI trong nhịp tháng, chưa quá `max_llm_workflows_per_day` (mặc định 2), chức danh đạt kiểm tra năng lực.
- **Tắt engine (không cần deploy):** `update kmc.org_settings set value = jsonb_set(value,'{enabled}','false') where key = 'autonomy_engine';`
- **Nhập doanh nghiệp có nguồn:** thêm lô vào `org_settings.prospect_import_queue` (`{"batches":[{"id","source","rows":[{legal_name, province, category, source_url, …}]}]}`) hoặc CSV ở CRM. Dòng không có URL nguồn bị loại.
- **Kiểm tra năng lực:** `src/core/evals/suites.ts`, chạy 1 lần/tuần (0 đồng), kết quả ở `kmc.agent_evals`; chức danh dưới 85 không được engine giao việc.
- **Benchmark thật:** Dashboard → "Token và chất lượng viết bài"; chạy lại chủ đề cũ không đăng bằng W03 `params.benchmark = true`.
  - Kết quả 07/12/2026 (6 chủ đề gốc, model thật, không cache): token/bài 42.559 → 21.873 (−48,6%); chi phí/bài 2.269 → 1.977 đ (−12,9%); lần gọi hỏng 24/48 → 0/17; QA đạt ngay lần đầu 3/6 → 6/6; hoàn tất 4/6 → 6/6.
  - Lịch benchmark là cron theo ngày/tháng (`10 8 7 12 *`) → **tắt ngay sau khi chạy**, nếu không sẽ chạy lại cùng ngày năm sau. Đã tắt cả 9 lịch BENCHMARK.
- **Rollback code:** `git revert <commit>` các commit KMC 2.0 (2c40fc5, 792b15f, 829d9ea, 949d58e, 89a3ba3) rồi đẩy `dev`.
- **Rollback database:** tắt engine trước, export bảng mới nếu cần, rồi chạy `db/rollback/0018_down.sql` (đã thử: migrate → rollback → migrate lại trên staging local).


## 11. Tiêu chuẩn bài viết trình độ chuyên gia (CEO 07/12/2026)

Áp dụng cho mọi bài W03, trừ tin nội bộ. Mã nguồn: `src/core/expert.ts`, `src/agents/article_research.ts`.

1. **A02 nghiên cứu trước** (bước `research`): tối đa 5 lượt tìm web bằng model mạnh; chỉ giữ nguồn có thật trong kết quả tìm kiếm, bỏ hãng cáp trong nước, sàn bán hàng, mạng xã hội. Dưới 4 nguồn → dừng, không viết.
2. **A04 viết** 1.800–2.600 từ: cơ chế, số liệu có nguồn [n], ví dụ tính, bảng nghiệm thu, chẩn đoán lỗi. Mục "Tài liệu tham khảo" do code dựng, model không tự ghi link.
3. **Luật tự động** (`qa-rules-v3`): R14_DEPTH (độ sâu tối thiểu `MIN_DEPTH`), R15_CALC (code tính lại, sai quá 3%), R1 (tiêu chuẩn ngành có trong nghiên cứu được nêu; nói về KAVIX vẫn phải có claim).
4. **A10 chấm bằng model mạnh**, dưới 75/100 → trả lại A04, tối đa 2 vòng.

Bài viết và lượt viết lại chạy qua Batch API (nửa giá, không lo quá giờ), nên một bài thường mất 1–3 giờ. Đảo ngược: `git revert` commit này; `agent_configs` chọn lại phiên bản trước của A02/A04/A10.
