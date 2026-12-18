# KMC AI Video Studio (14/12/2026)

Mục tiêu: KMC tự làm video marketing chất lượng cho KAVIX từ **cảnh quay thật** (nhà máy BMT, sản phẩm), số liệu chỉ từ **claim đã duyệt / MES**, qua QA ≥ 90 và **CEO duyệt** trước khi đăng.

## Kiến trúc (không thêm agent, không thêm dịch vụ ngoài HyperFrames)
| Phần | Ở đâu | Ghi chú |
|---|---|---|
| Kịch bản | A01 — Auto Mode: W30 qua AI Gateway (trần chi phí bước 3.000 đ); Creative Mode: Claude Code (gói Max) gọi công cụ `video_template`, `video_tu_lieu`, `video_tao`, `video_xem` | Cùng một bộ kiểm bằng code (`src/video/planner.ts`) |
| Dữ liệu | Supabase `kmc.media_assets`, `kmc.media_shots`, `kmc.video_jobs` (migration 0070) + `content_items` (content_type `video`) → `qa_checks` → `approvals` (publish_social, scope.kind=video) → `publications` (manual_export) | Byte video nằm trên đĩa VPS (Supabase gói free 1 GB) |
| Render | Video Worker trên VPS (`deploy/video`, Docker: 3 GB RAM, 3 CPU, read-only, no-new-privileges, cap-drop ALL) | Không mật khẩu DB, không khóa AI; chỉ `VIDEO_WORKER_TOKEN` |
| Dựng | HyperFrames 0.10.43 (`render`, `check`, biến composition, color grading), FFmpeg (cắt cảnh, đo, loudnorm), GSAP | Kit 6 cảnh `video/kit`, trình biên dịch `src/video/compose.ts` |
| Giọng đọc | Google Cloud TTS Chirp 3: HD (`GOOGLE_TTS_API_KEY`, giọng `vi-VN-Chirp3-HD-Aoede`, trần 500.000 ký tự/tháng — free 1 triệu, vượt tính tiền). Dự phòng: Azure AI Speech gói Free F0 (`AZURE_TTS_KEY` + `AZURE_TTS_REGION` trên VPS, giọng `vi-VN-HoaiMyNeural`; trần 400.000 ký tự/tháng do worker tự đếm). FPT.AI giữ làm đường cũ. Không có khóa hoặc lỗi = video không lời | Kokoro của HyperFrames không có tiếng Việt; FPT.AI Console ngừng nhận đăng ký TTS từ 06/07/2026 |
| Phụ đề | Theo thời điểm từ của lời đọc đã biết (`wordTimes`); Whisper (`hyperframes transcribe --language vi`) cho tư liệu có tiếng nói | |

## 6 template (`src/video/templates.ts`) — đổi dữ liệu, không lập trình lại
product · factory · testing · knowledge · sales_ad · brand. Mỗi template = thứ tự cảnh, ô chữ, khung thời lượng, thẻ cảnh quay cần, cảnh bắt buộc có claim, số cảnh quay thật tối thiểu. Tỷ lệ 9:16 / 16:9 / 1:1 Full HD; A/B = đổi hook/CTA + xoay cảnh quay.

## Kiểm soát (code cưỡng chế)
- Mọi con số trong chữ/lời phải có trong claim **gắn với chính cảnh đó** (bảng thông số: dựng thẳng từ MES, không qua AI; cỡ ruột đang chờ chốt không nêu số sợi).
- Bộ luật QA nội dung sẵn có (từ tuyệt đối, tiêu chuẩn không claim, câu chữ nội bộ, trùng nội dung, mâu thuẫn MES).
- Tư liệu phải `owned/licensed` + đã duyệt; thiếu cảnh quay thật tối thiểu → không render (không dùng hình AI thay).
- QA video 100 điểm (`src/video/qa.ts`) đo thật: độ phân giải, fps, codec, đoạn đen/đứng hình, LUFS/true peak, phụ đề, `hyperframes check` (vùng an toàn, cỡ chữ), thời lượng, quyền. Lỗi chặn → trượt dù điểm cao. Không đạt → không trình CEO.
- Chống trùng: `spec_hash` (storyboard + phiên bản kit) — worker dùng lại tệp đã render; phân tích tư liệu cache theo sha256 + phiên bản bộ phân tích.
- Dừng khẩn cấp: `control_flags` scope `all`/`video` → worker không nhận việc, heartbeat trả `stop`. Giới hạn video/ngày, trần đ/video trong `org_settings.video_studio`.
- Creative Mode: tệp dự án không được gọi tài nguyên ngoài (src/href http) → từ chối.

## Nhận diện, tự làm video, đăng Fanpage (CEO 15/12/2026)
- Logo góc trên phải + hotline dưới logo suốt video; cảnh kết ghi "Hotline/Zalo <số>" (+ web). Nguồn: `video_studio.hotline`, thiếu thì không dựng (`src/video/planner.ts` brandBoard, QA mục brand chặn).
- Tự làm video (`src/video/auto.ts`, bước `video_auto` trong tick): khi `auto_mode` bật, ngày `auto_days` (0=CN…6=T7, giờ VN) từ `auto_hour` tạo 1 việc W30/ngày. Đề bài: kế hoạch A01 (`video_plan`, công cụ `video_len_lich`), hết thì xoay vòng template đủ cảnh quay.
- Đăng Fanpage (`src/video/publish.ts`, outbox): khi `publish_facebook` bật, CEO duyệt → đăng bản điểm QA cao nhất; tải tệp từ worker bằng URL ký, đối chiếu sha256 trước khi gửi Meta. Caption = caption A01 (đã kiểm số liệu) + hotline.

## Cài đặt VPS (CEO chạy)
```
curl -fsSL https://raw.githubusercontent.com/ngoducbinh1987-wq/kavix-MKT-center/claude/project-thread-pvvdhe/deploy/video/install-video-worker.sh | sudo bash
```
Dán `VIDEO_WORKER_TOKEN` in ra vào Vercel. Nhập tư liệu: chép vào `/var/lib/kmc-video/inbox` rồi `docker exec kmc-video-worker npx tsx src/video/worker/import.ts --owned --tags ...`. Kéo thả tư liệu + xem video trên KMC: mở HTTPS cho worker bằng
```
curl -fsSL https://raw.githubusercontent.com/ngoducbinh1987-wq/kavix-MKT-center/dev/deploy/video/enable-https.sh | sudo bash
```
(Caddy cổng 10443 → 127.0.0.1:8787, giữ khi chạy lại `kavix caddy`), rồi đặt `video_studio.worker_public_url` = địa chỉ in ra. Trình duyệt tải thẳng lên worker bằng liên kết KMC ký cho từng tệp (30 phút), không qua Vercel; tối đa 2 GB/tệp.

## Kiểm thử
`npx vitest run tests/video_studio.test.ts` (18 ca: kịch bản, số liệu, ghép cảnh, dựng, QA, URL ký, luồng DB đầy đủ tới CEO duyệt). E2E thật: `VIDEO_E2E=1 VIDEO_RUNTIME_DIR=... HYPERFRAMES_BIN=... npx vitest run tests/video_e2e.test.ts` → `/tmp/ve2e/report.json` + mp4.

## Giọng đọc Azure (F0) — cài đặt

1. portal.azure.com → Create a resource → **Speech** (Azure AI services) → Pricing tier **Free F0**, Region **Southeast Asia**.
2. Resource → Keys and Endpoint → chép **KEY 1** và **Location/Region** (vd. `southeastasia`).
3. Trên VPS:
```
sudo sed -i 's|^AZURE_TTS_KEY=.*|AZURE_TTS_KEY=KHOA|; s|^AZURE_TTS_REGION=.*|AZURE_TTS_REGION=southeastasia|' /etc/kmc-video/worker.env
curl -fsSL https://raw.githubusercontent.com/ngoducbinh1987-wq/kavix-MKT-center/dev/deploy/video/install-video-worker.sh | sudo KMC_VIDEO_BRANCH=dev bash
```
(Bộ cài tự thêm các dòng `AZURE_TTS_*` còn thiếu vào worker.env; chạy bộ cài một lần trước nếu sed không thấy dòng.)
F0: 0,5 triệu ký tự/tháng, 20 lượt/60 giây (worker giãn cách 3,2 giây). Hết hạn mức Azure trả 429 → video không lời, không tính tiền. Đếm tại `/data/tts-usage.json`.

## Giọng đọc Google Chirp 3: HD — cài đặt (ưu tiên trước Azure)

1. console.cloud.google.com → chọn/tạo project → APIs & Services → Library → bật **Cloud Text-to-Speech API**. Project phải gắn tài khoản thanh toán (Google bắt buộc).
2. APIs & Services → Credentials → Create credentials → API key → Edit → API restrictions: **Restrict key** → chỉ chọn Cloud Text-to-Speech API → Save.
3. Trên VPS (lệnh 1 thêm dòng cấu hình, lệnh 2 điền khóa, lệnh 3 cài lại để nạp khóa):
```
curl -fsSL https://raw.githubusercontent.com/ngoducbinh1987-wq/kavix-MKT-center/dev/deploy/video/install-video-worker.sh | sudo KMC_VIDEO_BRANCH=dev bash
sudo sed -i 's|^GOOGLE_TTS_API_KEY=.*|GOOGLE_TTS_API_KEY=KHOA|' /etc/kmc-video/worker.env
curl -fsSL https://raw.githubusercontent.com/ngoducbinh1987-wq/kavix-MKT-center/dev/deploy/video/install-video-worker.sh | sudo KMC_VIDEO_BRANCH=dev bash
```
Google KHÔNG tự dừng khi hết 1 triệu ký tự miễn phí → worker tự dừng ở `GOOGLE_TTS_MONTHLY_CHAR_CAP` (500.000), sau đó video không lời. Nên đặt thêm Budget alert trong Billing.

## Video v2 — độ hấp dẫn (18/12, V-015)
- **Kịch bản:** mọi mẫu (version 2) mở bằng cảnh `hook` 2–3 giây (ô `line` ≤10 chữ, ô `highlight` 1–3 chữ). Quy tắc trong `CREATIVE_RULES` (`src/video/planner.ts`).
- **Dựng (KIT_VERSION 3):** cảnh ≥3,2 giây dùng 2 cảnh quay (`media2`, `cut_at`), zoom 1,12 / lia 5%, hook có "punch" 1,25→1,0.
- **Nhạc nền:** tải mp3 vào Thư viện tư liệu → loại âm thanh, thẻ `nhac-nen`, quyền "Được cấp phép"/"Sở hữu", bấm duyệt. Không có bài nào đạt → video không nhạc. Không dùng nhạc chưa rõ bản quyền.
- **AI chấm độ hấp dẫn:** worker gửi 6 ảnh khung hình 360px; A14 (GPT) chấm hook/khớp hình-lời/nhịp/hoàn thiện. Cần A14 bật. Trần 800 đ/bản, tính vào `ai:extra:month`. Tắt: `video_studio.creative_review=false`. Lỗi/không có ngân sách → bỏ qua chấm (không chặn).
- **Số liệu Facebook:** đồng bộ hiệu quả đọc `video_insights` (lượt xem, 10 giây, xem hết, thời gian xem TB) cho bài video; A01 nhận `video_da_dang` khi viết kịch bản.
- **Sau khi gộp:** chạy lại bộ cài worker trên VPS (để có ảnh khung hình gửi chấm).
